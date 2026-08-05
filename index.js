/**
 * index.js
 * -----------------------------------------------------------------------
 * 4-bot tactical Minecraft combat squad.
 *
 * SECURITY MODEL (read this before deploying):
 *   1. Every chat/whisper handler checks the REAL sender username against
 *      config.security.MASTER_USERS before doing anything else.
 *   2. Commands must also start with the configured PREFIX and include the
 *      correct PASSCODE. Both checks are required — whitelist alone is not
 *      enough if you ever loosen it, and passcode alone is not enough
 *      because usernames can't be trusted without the whitelist.
 *   3. Unauthorized attempts are logged server-side (Node console) only.
 *      The bots never acknowledge, echo, or react to them in-game, so an
 *      attacker gets no signal about whether they guessed right.
 *   4. All feedback to the owner (status, confirmations, errors) is sent
 *      via whisper, never public chat.
 * -----------------------------------------------------------------------
 */

const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { plugin: pvpPlugin } = require('mineflayer-pvp');
const Vec3 = require('vec3');
const config = require('./config');

const { MASTER_USERS, PASSCODE, PREFIX } = config.security;

// ---------------------------------------------------------------------
// Shared squad state (all bots read this to coordinate)
// ---------------------------------------------------------------------
const squad = {
  mode: 'idle',        // 'idle' | 'follow' | 'attack' | 'stop'
  targetName: null,    // username of the current PvP target
  master: null,        // username of whoever is currently in command
  bots: [],            // populated as each bot spawns
};

// ---------------------------------------------------------------------
// AUTHORIZATION HELPERS
// ---------------------------------------------------------------------

/**
 * Returns true only if `username` is an exact, case-sensitive match for
 * one of the configured MASTER_USERS. Never trust display names, chat
 * text, or anything the player could spoof — only the username field
 * mineflayer resolves from the server's player list.
 */
function isAuthorized(username) {
  return MASTER_USERS.includes(username);
}

/**
 * Parses a raw chat/whisper message into a command, IF it is correctly
 * prefixed and passcoded. Returns null for anything that doesn't match,
 * including near-misses (wrong passcode) — those get logged by the
 * caller as unauthorized attempts, not treated as almost-valid.
 *
 * Expected format: "<PREFIX> <PASSCODE> <command...>"
 *   e.g. "#op change-me-please squad kill Griefer123"
 */
function parseCommand(rawMessage) {
  const trimmed = rawMessage.trim();
  if (!trimmed.startsWith(PREFIX)) return null;

  const rest = trimmed.slice(PREFIX.length).trim();
  const [suppliedPasscode, ...commandParts] = rest.split(/\s+/);

  if (suppliedPasscode !== PASSCODE) return null;

  return commandParts.join(' ').trim(); // e.g. "squad kill Griefer123"
}

/**
 * Single entry point every chat/whisper listener must call before doing
 * anything else. Handles the whitelist check, the prefix/passcode check,
 * and unauthorized logging in one place so no handler can forget it.
 *
 * @returns {string|null} the parsed command string, or null if this
 *   message should be completely ignored in-game.
 */
function authorizeAndParse(bot, username, message) {
  // Never process a bot's own messages.
  if (username === bot.username) return null;

  const looksLikeAttempt = message.trim().startsWith(PREFIX);

  if (!isAuthorized(username)) {
    if (looksLikeAttempt) {
      console.warn(
        `[SECURITY] [${bot.username}] Unauthorized command attempt from "${username}": ${message}`
      );
    }
    return null; // Silently ignored in-game either way.
  }

  const command = parseCommand(message);
  if (looksLikeAttempt && command === null) {
    // Whitelisted user, but wrong passcode/format — still worth a log.
    console.warn(
      `[SECURITY] [${bot.username}] Bad passcode/format from authorized user "${username}": ${message}`
    );
  }
  return command;
}

/**
 * Sends feedback to the owner via whisper ONLY. Never use bot.chat() for
 * command responses — that would leak squad status/commands publicly.
 */
function tell(bot, username, message) {
  bot.whisper(username, message);
}

// ---------------------------------------------------------------------
// BOT FACTORY
// ---------------------------------------------------------------------
function createSquadBot(botConfig) {
  const bot = mineflayer.createBot({
    host: config.server.host,
    port: config.server.port,
    version: config.server.version,
    username: botConfig.username,
    auth: botConfig.auth || 'offline',
  });

  bot.loadPlugin(pathfinder);
  bot.loadPlugin(pvpPlugin);

  const state = {
    mlgArmed: false,       // true once a water bucket has been placed for MLG
    mlgPlacedAt: null,     // Vec3 of the placed water block, for pickup
    lastKnownTargetPos: null,
    lastSeenTargetAt: 0,
  };

  bot.once('spawn', () => {
    const movements = new Movements(bot);
    bot.pathfinder.setMovements(movements);
    console.log(`[${bot.username}] Spawned and ready.`);
    squad.bots.push(bot);
  });

  // -----------------------------------------------------------------
  // CHAT / WHISPER LISTENERS — authorization happens first, always.
  // -----------------------------------------------------------------
  bot.on('chat', (username, message) => {
    const command = authorizeAndParse(bot, username, message);
    if (!command) return; // Unauthorized, malformed, or not a command.
    handleCommand(bot, username, command, state);
  });

  bot.on('whisper', (username, message) => {
    const command = authorizeAndParse(bot, username, message);
    if (!command) return;
    handleCommand(bot, username, command, state);
  });

  bot.on('kicked', (reason) => console.log(`[${bot.username}] Kicked:`, reason));
  bot.on('error', (err) => console.log(`[${bot.username}] Error:`, err.message));

  // -----------------------------------------------------------------
  // COMBAT LOOP: crit jumping + weapon swap + focus fire
  // -----------------------------------------------------------------
  bot.on('physicsTick', () => {
    handleMlgClutch(bot, state);

    if (squad.mode !== 'attack' || !squad.targetName) return;

    const target = bot.players[squad.targetName]?.entity;
    if (target) {
      state.lastKnownTargetPos = target.position.clone();
      state.lastSeenTargetAt = Date.now();
      engageTarget(bot, target);
    } else {
      pursueLastKnown(bot, state);
    }
  });

  return bot;
}

// ---------------------------------------------------------------------
// COMMAND HANDLING (only reached after successful authorization)
// ---------------------------------------------------------------------
function handleCommand(bot, username, command, state) {
  const parts = command.split(/\s+/);
  const [group, action, ...args] = parts;

  if (group !== 'squad') return; // Not a recognized command family.

  switch (action) {
    case 'kill': {
      const targetPlayer = args[0];
      if (!targetPlayer) {
        tell(bot, username, 'Usage: squad kill <player>');
        return;
      }
      squad.mode = 'attack';
      squad.targetName = targetPlayer;
      squad.master = username;
      tell(bot, username, `Engaging target: ${targetPlayer}`);
      break;
    }

    case 'follow': {
      squad.mode = 'follow';
      squad.master = username;
      squad.targetName = null;
      bot.pvp.stop();
      startFollow(bot, username);
      tell(bot, username, 'Following in formation.');
      break;
    }

    case 'stop': {
      squad.mode = 'stop';
      squad.targetName = null;
      bot.pvp.stop();
      bot.pathfinder.setGoal(null);
      tell(bot, username, 'Disengaged. Holding position.');
      break;
    }

    case 'status': {
      const health = bot.health?.toFixed(1) ?? 'unknown';
      const food = bot.food?.toFixed(1) ?? 'unknown';
      const inventory = bot.inventory
        .items()
        .map((item) => `${item.name} x${item.count}`)
        .join(', ') || 'empty';
      tell(
        bot,
        username,
        `[${bot.username}] HP: ${health} | Food: ${food} | Inventory: ${inventory}`
      );
      break;
    }

    default:
      tell(bot, username, `Unknown command: "${action}"`);
  }
}

// ---------------------------------------------------------------------
// FOLLOW FORMATION
// ---------------------------------------------------------------------
function startFollow(bot, masterUsername) {
  const masterEntity = bot.players[masterUsername]?.entity;
  if (!masterEntity) {
    console.log(`[${bot.username}] Cannot see master "${masterUsername}" to follow.`);
    return;
  }
  const goal = new goals.GoalFollow(masterEntity, config.combat.followDistance);
  bot.pathfinder.setGoal(goal, true);
}

// ---------------------------------------------------------------------
// TARGET ENGAGEMENT: pathing, weapon swap, crit jump, attack
// ---------------------------------------------------------------------
function engageTarget(bot, target) {
  const distance = bot.entity.position.distanceTo(target.position);

  // Close distance via pathfinder if not already adjacent.
  if (distance > 3) {
    bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true);
  } else {
    bot.pathfinder.setGoal(null);
  }

  if (config.combat.weaponSwapEnabled) {
    equipBestWeapon(bot, target);
  }

  // Crit jump: jump just before attacking to land a falling-hit crit.
  if (distance <= 3 && Math.random() < config.combat.critJumpChance && bot.entity.onGround) {
    bot.setControlState('jump', true);
    setTimeout(() => bot.setControlState('jump', false), 150);
  }

  if (!bot.pvp.target) {
    bot.pvp.attack(target);
  }
}

/**
 * Simple swap heuristic:
 *  - If the enemy appears to be blocking with a shield, switch to axe
 *    (axes disable shields on hit).
 *  - Otherwise use a sword for consistent DPS.
 * This inspects the target's raised-hand pose via metadata when available;
 * falls back to sword if that can't be determined.
 */
function equipBestWeapon(bot, target) {
  const enemyBlocking = target.metadata && target.metadata[8] === 1; // hand-active flag (version dependent)
  const wantedItem = enemyBlocking ? 'axe' : 'sword';

  const held = bot.heldItem;
  if (held && held.name.includes(wantedItem)) return; // already equipped

  const match = bot.inventory
    .items()
    .find((item) => item.name.includes(wantedItem));
  if (match) {
    bot.equip(match, 'hand').catch(() => {});
  }
}

/**
 * If line-of-sight to the target entity is lost, move toward the last
 * known position instead of standing still, and give up after the
 * configured timeout.
 */
function pursueLastKnown(bot, state) {
  if (!state.lastKnownTargetPos) return;

  const elapsed = Date.now() - state.lastSeenTargetAt;
  if (elapsed > config.combat.targetLostTimeoutMs) {
    console.log(`[${bot.username}] Lost target — timeout reached, holding.`);
    bot.pathfinder.setGoal(null);
    state.lastKnownTargetPos = null;
    return;
  }

  bot.pathfinder.setGoal(
    new goals.GoalNear(
      state.lastKnownTargetPos.x,
      state.lastKnownTargetPos.y,
      state.lastKnownTargetPos.z,
      2
    ),
    true
  );
}

// ---------------------------------------------------------------------
// AUTOMATED MLG WATER BUCKET CLUTCH
// ---------------------------------------------------------------------
function handleMlgClutch(bot, state) {
  if (!config.mlg.enabled) return;

  const velocityY = bot.entity.velocity.y;
  const falling = velocityY < config.mlg.fallVelocityThreshold;

  if (falling && !state.mlgArmed && !bot.entity.onGround) {
    tryPlaceWaterBelow(bot, state);
  }

  if (state.mlgArmed && bot.entity.onGround) {
    pickUpWater(bot, state);
  }
}

function tryPlaceWaterBelow(bot, state) {
  const bucket = bot.inventory.items().find((item) => item.name === 'water_bucket');
  if (!bucket) return; // No water bucket available — can't clutch.

  const below = bot.blockAt(bot.entity.position.offset(0, -1, 0));
  if (!below) return;

  bot
    .equip(bucket, 'hand')
    .then(() => bot.activateBlock(below))
    .then(() => {
      state.mlgArmed = true;
      state.mlgPlacedAt = below.position.clone();
      console.log(`[${bot.username}] MLG water placed at ${below.position}.`);
    })
    .catch((err) => console.log(`[${bot.username}] MLG placement failed:`, err.message));
}

function pickUpWater(bot, state) {
  const emptyBucket = bot.inventory.items().find((item) => item.name === 'bucket');
  if (emptyBucket && state.mlgPlacedAt) {
    const waterBlock = bot.blockAt(state.mlgPlacedAt);
    if (waterBlock && waterBlock.name === 'water') {
      bot
        .equip(emptyBucket, 'hand')
        .then(() => bot.activateBlock(waterBlock))
        .catch(() => {});
    }
  }
  state.mlgArmed = false;
  state.mlgPlacedAt = null;
}

// ---------------------------------------------------------------------
// SPAWN THE SQUAD
// ---------------------------------------------------------------------
config.bots.forEach((botConfig) => createSquadBot(botConfig));

console.log(
  `Squad launching ${config.bots.length} bot(s). Authorized users: ${MASTER_USERS.join(', ')}`
);
