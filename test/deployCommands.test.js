const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { runDeployment } = require('../deploy-commands');

const clientId = '100000000000000001';
const guildId = '100000000000000002';
const env = { DISCORD_TOKEN: 'synthetic-token', CLIENT_ID: clientId };
const goodCommand = "module.exports = { data: { toJSON: () => ({ name: 'sample' }) }, execute() {} };";

function fixtures(t, files = { 'sample.js': goodCommand }) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xavier-deploy-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const commandsPath = path.join(temp, 'commands');
    const group = path.join(commandsPath, 'test');
    fs.mkdirSync(group, { recursive: true });
    for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(group, file), content);
    return { temp, commandsPath };
}

function capture() {
    const calls = [];
    return {
        calls,
        makeRest: () => ({ put: async (route, payload) => { calls.push({ route, payload }); } }),
    };
}

test('GUILD_ID registers one guild and never globally', async (t) => {
    const { commandsPath } = fixtures(t);
    const { makeRest, calls } = capture();
    await runDeployment({ args: [], env: { ...env, GUILD_ID: guildId }, commandsPath, makeRest, log() {} });
    assert.deepEqual(calls, [{ route: `/applications/${clientId}/guilds/${guildId}/commands`, payload: { body: [{ name: 'sample' }] } }]);
});

test('default or example GUILD_ID registers globally only', async (t) => {
    const { commandsPath } = fixtures(t);
    for (const value of [undefined, 'BURAYA_TEST_SUNUCU_ID_YAPISTIRIN']) {
        const { makeRest, calls } = capture();
        await runDeployment({ args: [], env: { ...env, GUILD_ID: value }, commandsPath, makeRest, log() {} });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].route, `/applications/${clientId}/commands`);
    }
});

test('malformed, duplicate, and empty commands never call bulk overwrite', async (t) => {
    for (const [files, error] of [
        [{ 'a-sample.js': goodCommand, 'z-broken.js': "throw new Error('failed to import');" }, /z-broken.js/],
        [{ 'a.js': goodCommand, 'b.js': goodCommand }, /yinelenmiş/],
        [{}, /Komut bulunamadı/],
    ]) {
        const { commandsPath } = fixtures(t, files);
        const { makeRest, calls } = capture();
        await assert.rejects(runDeployment({ args: [], env, commandsPath, makeRest, log() {} }), error);
        assert.equal(calls.length, 0);
    }
});

test('bad GUILD_ID fails instead of falling back to global registration', async (t) => {
    const { commandsPath } = fixtures(t);
    const { makeRest, calls } = capture();
    await assert.rejects(runDeployment({ args: [], env: { ...env, GUILD_ID: 'bad' }, commandsPath, makeRest }), /GUILD_ID/);
    assert.equal(calls.length, 0);
});

test('registration failure propagates to the CLI', async (t) => {
    const { temp } = fixtures(t);
    const discord = require.resolve('discord.js');
    const preload = path.join(temp, 'mock.cjs');
    fs.writeFileSync(preload, `require(${JSON.stringify(discord)}).REST.prototype.put = async () => {
        throw new Error('fake Discord outage');
    };`);
    const result = spawnSync(process.execPath, ['--require', preload, path.resolve(__dirname, '../deploy-commands.js')], {
        cwd: temp,
        env: { ...env, GUILD_ID: guildId },
        encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /fake Discord outage/);
});

test('CLI dry run validates the real command set without credentials or network', (t) => {
    const { temp } = fixtures(t);
    const result = spawnSync(process.execPath, [path.resolve(__dirname, '../deploy-commands.js'), '--dry-run'], {
        cwd: temp,
        env: {},
        encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /[1-9]\d* komut doğrulandı; hedef: global/);
});
