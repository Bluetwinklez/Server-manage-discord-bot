const { REST, Routes } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');

const SNOWFLAKE = /^\d{17,20}$/;
const TOKEN_PLACEHOLDER = 'BURAYA_BOT_TOKENINI_YAPISTIRIN';
const GUILD_PLACEHOLDER = 'BURAYA_TEST_SUNUCU_ID_YAPISTIRIN';
const CLIENT_PLACEHOLDER = 'BURAYA_BOT_CLIENT_ID_YAPISTIRIN';

function loadCommands(commandsPath = path.join(__dirname, 'src/commands')) {
    const commands = [];
    const names = new Set();
    for (const folder of fs.readdirSync(commandsPath, { withFileTypes: true })) {
        if (!folder.isDirectory()) continue;
        const folderPath = path.join(commandsPath, folder.name);
        for (const file of fs.readdirSync(folderPath, { withFileTypes: true })) {
            if (!file.isFile() || !file.name.endsWith('.js')) continue;
            const filePath = path.join(folderPath, file.name);
            const label = path.relative(commandsPath, filePath);
            try {
                const command = require(filePath);
                if (typeof command.data?.toJSON !== 'function' || typeof command.execute !== 'function') {
                    throw new Error('Komut verisi veya çalıştırma işlevi eksik.');
                }
                const data = command.data.toJSON();
                if (typeof data.name !== 'string' || !data.name || names.has(data.name)) {
                    throw new Error('Komut adı eksik veya yinelenmiş.');
                }
                names.add(data.name);
                commands.push(data);
            } catch (error) {
                // Discord bulk overwrite removes commands omitted from its payload.
                throw new Error(`Komut doğrulanamadı (${label}): ${error.message}`, { cause: error });
            }
        }
    }
    if (!commands.length) throw new Error('Komut bulunamadı; boş liste Discord’a gönderilmez.');
    return commands;
}

function resolveGuildId(value = '') {
    const guildId = value.trim();
    if (!guildId || guildId === GUILD_PLACEHOLDER) return null;
    if (!SNOWFLAKE.test(guildId)) throw new Error('GUILD_ID geçerli bir Discord sunucu kimliği değil.');
    return guildId;
}

function resolveCredentials(env) {
    const token = (env.DISCORD_TOKEN || '').trim();
    if (!token || token === TOKEN_PLACEHOLDER) throw new Error('DISCORD_TOKEN tanımlanmamış.');
    const configuredClientId = (env.CLIENT_ID || '').trim();
    const clientId = !configuredClientId || configuredClientId === CLIENT_PLACEHOLDER
        ? Buffer.from(token.split('.')[0], 'base64').toString('utf8')
        : configuredClientId;
    if (!SNOWFLAKE.test(clientId)) throw new Error('CLIENT_ID geçerli bir Discord uygulama kimliği değil.');
    return { token, clientId };
}

async function runDeployment({
    args = process.argv.slice(2),
    env = process.env,
    commandsPath,
    makeRest = (token) => new REST({ version: '10' }).setToken(token),
    log = console.log,
} = {}) {
    if (args.length > 1 || (args.length === 1 && args[0] !== '--dry-run')) {
        throw new Error('Kullanım: npm run deploy -- [--dry-run]');
    }
    const commands = loadCommands(commandsPath);
    const guildId = resolveGuildId(env.GUILD_ID);
    const target = guildId ? `sunucu ${guildId}` : 'global';
    if (args[0] === '--dry-run') {
        log(`Kuru prova: ${commands.length} komut doğrulandı; hedef: ${target}. Discord’a istek gönderilmedi.`);
        return;
    }

    const { token, clientId } = resolveCredentials(env);
    const route = guildId
        ? Routes.applicationGuildCommands(clientId, guildId)
        : Routes.applicationCommands(clientId);
    await makeRest(token).put(route, { body: commands });
    log(`${commands.length} komut kaydedildi; hedef: ${target}.`);
}

if (require.main === module) {
    require('dotenv').config({ override: true, quiet: true });
    runDeployment().catch((error) => {
        console.error(`Komutlar kaydedilemedi: ${error.message}`);
        process.exitCode = 1;
    });
}

module.exports = { loadCommands, runDeployment };
