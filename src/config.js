// Reads every setting from environment variables (the .env file locally,
// or the "Environment" page on Render). Nothing secret is written in code.

function list(value) {
  return (value || '').split(',').map((s) => s.trim()).filter(Boolean);
}

module.exports = {
  port: Number(process.env.PORT) || 3000,
  databaseUrl: process.env.DATABASE_URL,
  // Address of this site, used by the fake-postback script.
  baseUrl: process.env.BASE_URL || `http://localhost:${Number(process.env.PORT) || 3000}`,

  // Email verification is OFF unless you set REQUIRE_EMAIL_VERIFICATION=true.
  requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',

  // The address used inside emailed links. It comes from settings, NEVER from
  // the visitor's request, so an attacker can't make us email a fake link.
  publicUrl() {
    if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/+$/, '');
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
    return `http://localhost:${Number(process.env.PORT) || 3000}`;
  },

  networks: {
    cpx: {
      // "App secure hash" from the CPX publisher dashboard.
      secret: process.env.CPX_SECURE_HASH || '',
    },
    adgate: {
      // A long random password YOU invent and put inside the postback URL.
      postbackKey: process.env.ADGATE_POSTBACK_KEY || '',
      // AdGate's server IPs (comma separated). Empty = don't check IPs (testing only).
      allowedIps: list(process.env.ADGATE_ALLOWED_IPS),
    },
  },
};
