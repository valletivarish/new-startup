import { PriceCalc } from './bits';

/** Pricing: what a call costs, the four plans, and a calculator that marks the plan that fits. */
export function Pricing() {
  return (
    <section className="sec pp" id="pricing" data-sec data-ground="paper" data-flip aria-labelledby="price-h">
      <div className="wrap price">
        <h2 id="price-h" className="h2" data-words>
          About ₹20 to ₹30 for a call your team doesn’t have to make
        </h2>
        <p className="lede">
          Minutes are used only while somebody is on the line: calls nobody answers, busy lines and voicemail use
          none. There is no fee per person on your team.
        </p>
        <PriceCalc />
      </div>
    </section>
  );
}
