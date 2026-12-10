/**
 * A signed-in person with no workspace: the invitations waiting for their own verified email, accepting one
 * without a token, and where they lost access (removed, or paused). Real app, real RLS, real Better Auth.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@platform/db';

import { superDatabase } from './setup/fixtures.js';
import {
  createOrganization,
  inviteAndCaptureToken,
  registerUser,
  startApi,
  type ApiHarness,
  type TestActor,
} from './setup/api-harness.js';

let api: ApiHarness;

beforeAll(async () => {
  api = await startApi();
}, 120_000);

afterAll(async () => {
  await api?.close();
});

async function verifyEmail(email: string) {
  const su = superDatabase();
  try {
    await su.db.execute(sql`update users set email_verified = true where email = ${email}`);
  } finally {
    await su.close();
  }
}

const get = (actor: TestActor, url: string) => api.request({ method: 'GET', url, cookie: actor.cookie });
const post = (actor: TestActor, url: string, payload: Record<string, unknown> = {}) =>
  api.request({ method: 'POST', url, cookie: actor.cookie, payload });
const invitesOf = async (actor: TestActor) =>
  (JSON.parse((await get(actor, '/auth/my-invitations')).body) as { invitations: Record<string, unknown>[] }).invitations;
const meOf = async (actor: TestActor) => JSON.parse((await get(actor, '/auth/me')).body);

async function ownerWithOrg(name: string): Promise<TestActor> {
  const owner = await registerUser(api, 'nw-owner');
  await createOrganization(api, owner, name);
  return owner;
}

async function membershipId(owner: TestActor, email: string): Promise<string> {
  const list = JSON.parse((await get(owner, '/organization/members')).body).members as {
    membershipId: string;
    email: string;
  }[];
  return list.find((m) => m.email === email)!.membershipId;
}

describe('GET /auth/my-invitations', () => {
  it('lists only invitations for the signed-in verified email, and never leaks the token', async () => {
    const owner = await ownerWithOrg('Waiting Freight');
    const other = await ownerWithOrg('Other Freight');
    const person = await registerUser(api, 'nw-person');
    await inviteAndCaptureToken(api, owner, person.email, 'recruiter');
    const stranger = await registerUser(api, 'nw-stranger');
    await inviteAndCaptureToken(api, other, stranger.email, 'viewer');

    // Until the email is verified the invitation is not shown: the email is the only proof it is theirs.
    expect(await invitesOf(person)).toEqual([]);
    await verifyEmail(person.email);

    const list = await invitesOf(person);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ organizationName: 'Waiting Freight' });
    expect(JSON.stringify(list)).not.toMatch(/token/i);
  });

  it('is empty for a person nobody invited, and needs a session', async () => {
    const loner = await registerUser(api, 'nw-loner');
    await verifyEmail(loner.email);
    expect(await invitesOf(loner)).toEqual([]);
    expect((await api.request({ method: 'GET', url: '/auth/my-invitations' })).statusCode).toBe(401);
  });
});

describe('POST /auth/my-invitations/:id/accept', () => {
  it('joins the workspace without a token and makes it the open one', async () => {
    const owner = await ownerWithOrg('Join Freight');
    const person = await registerUser(api, 'nw-joiner');
    await verifyEmail(person.email);
    await inviteAndCaptureToken(api, owner, person.email, 'recruiter');
    const [invite] = await invitesOf(person);

    const res = await post(person, `/auth/my-invitations/${invite!.id}/accept`);
    expect(res.statusCode).toBe(201);
    const me = await meOf(person);
    expect(me.activeOrganization.role).toBe('recruiter');
    expect(me.lostAccess).toBeNull();
    expect(await invitesOf(person)).toEqual([]);
    // Single use.
    expect((await post(person, `/auth/my-invitations/${invite!.id}/accept`)).statusCode).toBe(404);
  });

  it("will not accept someone else's invitation, or one for an unverified email", async () => {
    const owner = await ownerWithOrg('Private Freight');
    const invited = await registerUser(api, 'nw-invited');
    await verifyEmail(invited.email);
    await inviteAndCaptureToken(api, owner, invited.email, 'viewer');
    const [invite] = await invitesOf(invited);

    const thief = await registerUser(api, 'nw-thief');
    await verifyEmail(thief.email);
    expect((await post(thief, `/auth/my-invitations/${invite!.id}/accept`)).statusCode).toBe(404);
    expect((await meOf(thief)).activeOrganization).toBeNull();

    const unverified = await registerUser(api, 'nw-unverified');
    await inviteAndCaptureToken(api, owner, unverified.email, 'viewer');
    // Even with the right id, an unverified email cannot claim it.
    expect((await post(unverified, `/auth/my-invitations/${invite!.id}/accept`)).statusCode).toBe(404);
  });
});

describe('GET /auth/me lostAccess', () => {
  it('names the workspace a removed person lost, until they are back in', async () => {
    const owner = await ownerWithOrg('Leaving Freight');
    const member = await registerUser(api, 'nw-member');
    await verifyEmail(member.email);
    const token = await inviteAndCaptureToken(api, owner, member.email, 'recruiter');
    await post(member, '/invitations/accept', { token });
    const id = await membershipId(owner, member.email);

    const removed = await api.request({ method: 'DELETE', url: `/organization/members/${id}`, cookie: owner.cookie });
    expect(removed.statusCode).toBe(200);
    // Their session ended; a new one has no workspace and one plain reason.
    const fresh = { ...member, cookie: await (await import('./setup/api-harness.js')).login(api, member.email) };
    const me = await meOf(fresh);
    expect(me.activeOrganization).toBeNull();
    expect(me.lostAccess).toEqual({ organizationName: 'Leaving Freight', reason: 'removed' });

    // Invited again and accepted: the note goes.
    await inviteAndCaptureToken(api, owner, member.email, 'recruiter');
    const [again] = await invitesOf(fresh);
    await post(fresh, `/auth/my-invitations/${again!.id}/accept`);
    expect((await meOf(fresh)).lostAccess).toBeNull();
  });

  it('says a paused person is paused, and has nothing for a person who never had a workspace', async () => {
    const owner = await ownerWithOrg('Pausing Freight');
    const member = await registerUser(api, 'nw-paused');
    const token = await inviteAndCaptureToken(api, owner, member.email, 'recruiter');
    await post(member, '/invitations/accept', { token });
    const id = await membershipId(owner, member.email);

    const res = await api.request({
      method: 'PATCH',
      url: `/organization/members/${id}/status`,
      cookie: owner.cookie,
      payload: { status: 'suspended' },
    });
    expect(res.statusCode).toBe(200);
    const fresh = { ...member, cookie: await (await import('./setup/api-harness.js')).login(api, member.email) };
    expect((await meOf(fresh)).lostAccess).toEqual({ organizationName: 'Pausing Freight', reason: 'suspended' });

    const newcomer = await registerUser(api, 'nw-newcomer');
    expect((await meOf(newcomer)).lostAccess).toBeNull();
  });

  it("does not show one workspace's removal to another person", async () => {
    const owner = await ownerWithOrg('Isolated Freight');
    const a = await registerUser(api, 'nw-a');
    const bystander = await registerUser(api, 'nw-b');
    const token = await inviteAndCaptureToken(api, owner, a.email, 'viewer');
    await post(a, '/invitations/accept', { token });
    await api.request({
      method: 'DELETE',
      url: `/organization/members/${await membershipId(owner, a.email)}`,
      cookie: owner.cookie,
    });
    expect((await meOf(bystander)).lostAccess).toBeNull();
  });
});

describe('POST /auth/resend-verification', () => {
  it('emails the person a link, the link verifies them, and their waiting invitation then shows', async () => {
    const owner = await ownerWithOrg('Verify Freight');
    const person = await registerUser(api, 'nw-verify');
    await inviteAndCaptureToken(api, owner, person.email, 'viewer');
    expect((await meOf(person)).user.emailVerified).toBe(false);
    expect(await invitesOf(person)).toEqual([]);

    const before = api.outbox.length;
    const res = await post(person, '/auth/resend-verification');
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body)).toEqual({ sent: true, alreadyVerified: false });
    const mail = api.outbox.slice(before).find((m) => m.to === person.email && /confirm/i.test(m.subject));
    expect(mail).toBeDefined();
    const token = /verify-email\?token=([^&\s"]+)/.exec(mail!.text)?.[1];
    expect(token).toBeTruthy();

    // Opening the link (the web address proxies /api/auth to the API) verifies the email.
    const verify = await api.request({ method: 'GET', url: `/api/auth/verify-email?token=${token}` });
    expect([200, 302]).toContain(verify.statusCode);
    expect((await meOf(person)).user.emailVerified).toBe(true);
    expect(await invitesOf(person)).toHaveLength(1);

    // Already verified: nothing is sent.
    const again = await post(person, '/auth/resend-verification');
    expect(JSON.parse(again.body)).toEqual({ sent: false, alreadyVerified: true });
  });

  it('is limited to three every ten minutes per person, and needs a session', async () => {
    const person = await registerUser(api, 'nw-limited');
    const codes: number[] = [];
    for (let i = 0; i < 5; i += 1) codes.push((await post(person, '/auth/resend-verification')).statusCode);
    expect(codes.slice(0, 3)).toEqual([201, 201, 201]);
    expect(codes.slice(3)).toEqual([429, 429]);
    expect((await api.request({ method: 'POST', url: '/auth/resend-verification', payload: {} })).statusCode).toBe(401);
  });
});
