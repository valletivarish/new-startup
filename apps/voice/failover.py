"""No dead air when a supplier fails: a second supplier takes over for the rest of the call.

Pipecat's own failover (ServiceSwitcherStrategyFailover) only moves when a service says it can never work
again (a rejected key). A timeout, a 5xx or a dropped connection leaves the service "usable", and the caller
hears nothing. `ForwardFailover` moves on at any error from the active service, and never moves back, so one
flaky supplier cannot ping-pong the call. `Watched` adds what no error covers: a voice that accepts the text
and then never plays a sound.
"""

from __future__ import annotations

import asyncio

from loguru import logger
from pipecat.frames.frames import ErrorFrame, Frame, InterruptionFrame, TTSAudioRawFrame, TTSSpeakFrame, TTSTextFrame
from pipecat.pipeline.service_switcher import ServiceSwitcher, ServiceSwitcherStrategyManual
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.utils.errors import ErrorCategory

# A voice that has not played anything this long after being given a line is treated as failed.
# ElevenLabs and Chirp start in under a second; Gemini TTS in about two.
HEAR_SECS = 5.0
# How much longer a hung supplier request is left running after the watchdog fires, before it is abandoned.
HANG_MARGIN_SECS = 1.0


class ForwardFailover(ServiceSwitcherStrategyManual):
    """Any error from the active service moves the call to the next usable one in the list.

    Events: on_service_switched(strategy, new_service) from Pipecat, and on_exhausted(strategy, failed, error)
    when the last service failed and nothing is left to move to.
    """

    def __init__(self, services: list[FrameProcessor]):
        super().__init__(services)
        self.failed: FrameProcessor | None = None  # the service the last switch moved away from
        self.failed_why = ""  # what that service did wrong, for the log line of the switch
        self._register_event_handler("on_exhausted")

    async def advance(self, why: str = "no answer in time") -> FrameProcessor | None:
        """Move to the next usable service; None when there is none."""
        failed = self._active_service
        for service in self._services[self._services.index(failed) + 1 :]:
            if service.is_usable:
                self.failed, self.failed_why = failed, why
                # A voice that answers late must not talk over (or repeat) the one that took over.
                failed.muted = True
                return await self._set_active_if_available(service)
        return None

    async def handle_error(self, error: ErrorFrame) -> FrameProcessor | None:
        failed = error.processor or self._active_service
        if failed is not self._active_service:
            return None
        line = getattr(failed, "line", "").strip()  # only voices have one
        if line and not any(c.isalnum() for c in line):
            return None  # a line of only punctuation has nothing to hear; its "no audio" is not a failure
        switched = await self.advance(str(error.error)[:200])
        if not switched:
            await self._call_event_handler("on_exhausted", self._active_service, error)
        return switched


def failover(services: list[FrameProcessor]) -> ServiceSwitcher[ForwardFailover]:
    """The services as one pipeline step: the first speaks until it fails, then the next."""
    return ServiceSwitcher(services, ForwardFailover)


def respeak_on_switch(voices: ServiceSwitcher[ForwardFailover], refund=None) -> None:
    """When the voice changes, the new one says the line the old one was given, unless some of it played.

    `refund(chars)` is told how many characters of the old voice's count were for lines it never played,
    because the new voice's own count will include them again.
    """
    @voices.strategy.event_handler("on_service_switched")
    async def _(strategy, service):
        failed = strategy.failed
        logger.error(f"voice supplier {failed.name} failed ({strategy.failed_why}); the call moved to backup {service.name}")
        failed.orphan = lambda text: voices.queue_frame(TTSSpeakFrame(text))  # later lines
        # Every line the dead voice took but never played, in order (a reply is several short lines).
        if refund:
            refund(sum(len(t) for _, t in failed.unheard))
        while failed.unheard:  # lines may still be added while we await
            _, text = failed.unheard.pop(0)
            await voices.queue_frame(TTSSpeakFrame(text))


class Watched:
    """Mixin for a voice (put it first in the bases): remembers the line it was given and whether any
    sound of it played, and reports an error if nothing plays within HEAR_SECS.

    Also turns an ErrorFrame a voice merely yields into a real error from this voice, so the failover
    can tell which service failed (a yielded one carries no sender).
    """

    hear_secs = HEAR_SECS

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.line = ""
        self.heard = False
        self.muted = False
        # (context id, line) in the order given. Pipecat reuses one context id for every sentence of a model
        # reply, so the id alone cannot tell the lines apart.
        self.unheard: list[tuple[str, str]] = []
        self._yielded: set[int] = set()  # audio run_tts handed up itself, so push_frame does not count it twice
        self.orphan = None  # set on a switch: where the lines still queued behind a dead voice go
        self._dog: asyncio.Task | None = None

    def _stop_dog(self) -> None:
        if self._dog:
            self._dog.cancel()
            self._dog = None

    async def _watch(self, text: str) -> None:
        await asyncio.sleep(self.hear_secs)
        if not self.heard:
            self._dog = None
            await self.push_error(f"no sound {self.hear_secs:g} s after the line {text[:40]!r}", category=ErrorCategory.UNKNOWN)

    async def run_tts(self, text: str, context_id: str):
        if self.muted:  # replaced: the rest of that reply is spoken by the voice that took over
            if self.orphan:
                await self.orphan(text)
            else:  # the switch is still under way; its handler speaks whatever is left here
                self.unheard.append((context_id, text))
            return
        self.line, self.heard = text, False
        entry = (context_id, text)
        self.unheard.append(entry)
        self._stop_dog()
        self._dog = asyncio.create_task(self._watch(text))
        gen = super().run_tts(text, context_id)
        try:
            while True:
                try:
                    # A supplier that hangs, before or in the middle of a line, would block every line queued
                    # behind it (aiohttp waits 300 s): give up a little after the watchdog has called for the switch.
                    frame = await asyncio.wait_for(anext(gen), self.hear_secs + HANG_MARGIN_SECS)
                except StopAsyncIteration:
                    break
                if isinstance(frame, ErrorFrame):
                    self._stop_dog()
                    await self.push_error(frame.error, exception=frame.exception)
                    continue
                if isinstance(frame, TTSAudioRawFrame):
                    self.heard = True
                    self._stop_dog()
                    if entry in self.unheard:  # this line played; its siblings did not
                        self.unheard.remove(entry)
                    self._yielded.add(id(frame))
                yield frame
        except TimeoutError:
            self._stop_dog()
            await self.push_error(f"no sound from the line {text[:40]!r}", category=ErrorCategory.UNKNOWN)
        except Exception as err:  # noqa: BLE001 — a failing voice is the failover's job, not the call's
            self._stop_dog()
            await self.push_error(f"voice failed: {err}", exception=err)
        finally:
            await gen.aclose()

    async def push_frame(self, frame: Frame, direction: FrameDirection = FrameDirection.DOWNSTREAM):
        if self.muted and isinstance(frame, (TTSAudioRawFrame, TTSTextFrame)):
            return
        # A line that played nothing is spoken again by the next voice, which adds its text: not twice.
        if isinstance(frame, TTSTextFrame) and (frame.context_id, frame.text) in self.unheard:
            return
        if isinstance(frame, TTSAudioRawFrame):  # a websocket voice plays its sound outside run_tts
            self.heard = True
            self._stop_dog()
            if id(frame) in self._yielded:
                self._yielded.discard(id(frame))
            else:
                # ponytail: a websocket voice gives no per-line marker, so each sound frame clears the oldest
                # line of its context; a dead one may skip a sibling. Upgrade when the voice reports line ends.
                for i, (ctx, _) in enumerate(self.unheard):
                    if ctx == frame.context_id:
                        del self.unheard[i]
                        break
        await super().push_frame(frame, direction)

    async def process_frame(self, frame: Frame, direction: FrameDirection):
        if isinstance(frame, InterruptionFrame):  # the caller spoke over it: no sound is expected now
            self._stop_dog()
            self.unheard.clear()  # an abandoned line must not be re-spoken by the next voice
        await super().process_frame(frame, direction)

    async def cleanup(self):
        self._stop_dog()
        await super().cleanup()
