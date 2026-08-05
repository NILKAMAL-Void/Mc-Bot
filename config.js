/**
 * config.js
 * -----------------------------------------------------------------------
 * Central configuration for the tactical squad. Edit this file to point
 * at your server, define your bot accounts, and set who is allowed to
 * issue commands.
 * -----------------------------------------------------------------------
 */

module.exports = {
  // ---------------------------------------------------------------------
  // SERVER CONNECTION
  // ---------------------------------------------------------------------
  server: {
    host: 'Nilkamal44410.aternos.me',       // Server IP or hostname
    port: 12259,             // Server port
    version: '1.21.1',       // Minecraft version (must match server)
  },

  // ---------------------------------------------------------------------
  // BOT ACCOUNTS
  // Each entry spawns one bot in the squad. 'offline' auth works for
  // cracked/LAN servers. Use 'microsoft' + email for premium accounts
  // (the mineflayer auth flow will prompt for device-code login).
  // ---------------------------------------------------------------------
  bots: [
    { username: 'bapidonthavenut', auth: 'offline' },
    { username: 'Nigga', auth: 'offline' },
    { username: 'Chuter', auth: 'offline' },
    { username: 'Debojit_Sucker', auth: 'offline' },
  ],

  // ---------------------------------------------------------------------
  // SECURITY / AUTHORIZATION
  // ---------------------------------------------------------------------
  security: {
    // Only these exact usernames may issue commands. Case-sensitive
    // match is enforced in index.js against the sender's real username,
    // never against a user-suppliable field.
    MASTER_USERS: ['Nilkamal_Playz', '.deadlybow1'],

    // Secret passcode required after the command prefix, e.g.:
    //   #op <PASSCODE> squad kill Griefer123
    // Change this to something private before deploying. Treat it like
    // a password — anyone with it and a whitelisted name can command
    // the squad.
    PASSCODE: 'ns',

    // Command prefix used to detect (and then validate) squad commands.
    PREFIX: '#op',
  },

  // ---------------------------------------------------------------------
  // COMBAT TUNING
  // ---------------------------------------------------------------------
  combat: {
    followDistance: 2,          // Blocks to keep from master while following
    formationSpacing: 2,        // Blocks between bots in formation
    critJumpChance: 0.9,        // Probability of jumping before an attack (crit)
    weaponSwapEnabled: true,    // Allow axe/shield/sword auto-swap logic
    targetLostTimeoutMs: 8000,  // Time to keep pursuing last-known position
  },

  // ---------------------------------------------------------------------
  // MLG WATER BUCKET CLUTCH
  // ---------------------------------------------------------------------
  mlg: {
    enabled: true,
    fallVelocityThreshold: -0.6, // bot.entity.velocity.y below this arms the clutch
    minFallDistanceBlocks: 4,     // only arm clutch after falling this far
  },
};
