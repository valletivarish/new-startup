/**
 * The tool catalogue, its grants, and its execution records — against the
 * real API, real guards and real RLS.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi, type ApiHarness } from './setup/api-harness.js';
import { publishedAgent, type AgentWorld } from './setup/agent-fixtures.js';
import {
  addMember,
  grantTool,
  installTools,
  type CatalogueTool,
} from './setup/tool-fixtures.js';

let api: ApiHarness;
let world: AgentWorld;
let tools: Map<string, CatalogueTool>;

beforeAll(async () => {
  api = await startApi();
  world = await publishedAgent(api, 'tools');
  tools = await installTools(api, world.owner);
}, 120_000);

afterAll(async () => {
  await api?.close();
});

describe('the catalogue', () => {
  it('installs exactly the built-in declarations', () => {
    expect([...tools.keys()].sort()).toEqual([
      'calculator',
      'deterministic_business_action',
      'test_echo',
      'test_structured_output',
    ]);
  });

  it('declares permissions drawn from the existing catalogue', () => {
    expect(tools.get('calculator')?.requiredPermission).toBe('agents.test');
    expect(tools.get('deterministic_business_action')?.requiredPermission).toBe(
      'workflows.run',
    );
  });

  it('is idempotent — reinstalling does not duplicate rows', async () => {
    const again = await installTools(api, world.owner);
    expect(again.size).toBe(tools.size);
    const listed = await api.request({
      method: 'GET',
      url: '/tools',
      cookie: world.owner.cookie,
    });
    expect(JSON.parse(listed.body).tools).toHaveLength(4);
  });

  it('grants and revokes a tool for one agent', async () => {
    const echo = tools.get('test_echo') as CatalogueTool;
    await grantTool(api, world, echo.id);

    const granted = await api.request({
      method: 'GET',
      url: `/agents/${world.agentId}/tools`,
      cookie: world.owner.cookie,
    });
    expect(
      (JSON.parse(granted.body).tools as CatalogueTool[]).map((t) => t.name),
    ).toContain('test_echo');

    const revoked = await api.request({
      method: 'DELETE',
      url: `/agents/${world.agentId}/tools/${echo.id}`,
      cookie: world.owner.cookie,
    });
    expect(revoked.statusCode).toBe(200);

    const after = await api.request({
      method: 'GET',
      url: `/agents/${world.agentId}/tools`,
      cookie: world.owner.cookie,
    });
    expect(JSON.parse(after.body).tools).toHaveLength(0);

    // Re-grant for the execution tests below.
    await grantTool(api, world, echo.id);
  });

  it('rejects a tool id from another organization as a 404', async () => {
    const other = await publishedAgent(api, 'tools-other');
    const otherTools = await installTools(api, other.owner);
    const foreign = otherTools.get('test_echo') as CatalogueTool;

    const res = await api.request({
      method: 'POST',
      url: `/agents/${world.agentId}/tools`,
      cookie: world.owner.cookie,
      payload: { toolId: foreign.id },
    });
    expect(res.statusCode).toBe(404);
  });

  it('refuses catalogue changes without agents.update', async () => {
    const analyst = await addMember(api, world, 'analyst', 'tools-analyst');
    const res = await api.request({
      method: 'POST',
      url: '/tools/install-builtins',
      cookie: analyst.cookie,
      payload: {},
    });
    expect(res.statusCode).toBe(403);
  });
});
