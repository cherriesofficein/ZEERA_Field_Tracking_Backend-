'use strict';

const { randomUUID, createHash } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { unauthorized } = require('./api-error');

const issuer = 'zeera-field';
const algorithm = 'HS256';
const accessLifetime = 24 * 60 * 60;
const sessionLifetime = 30 * 24 * 60 * 60;

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function issueTokens(config, subject, sid, expiresAt) {
  const now = Math.floor(Date.now() / 1000);
  const refreshExp = Math.floor(expiresAt.getTime() / 1000);
  const accessExp = Math.min(now + accessLifetime, refreshExp);
  if (accessExp <= now) throw unauthorized();

  function sign(kind, secret, exp) {
    return jwt.sign({ sid, kind, iat: now, exp }, secret, {
      algorithm, issuer, audience: 'zeera-field-' + kind,
      subject: String(subject), jwtid: randomUUID(),
    });
  }

  return {
    tokenType: 'Bearer',
    accessToken: sign('access', config.JWT_ACCESS_SECRET, accessExp),
    refreshToken: sign('refresh', config.JWT_REFRESH_SECRET, refreshExp),
    expiresIn: accessExp - now,
    refreshExpiresIn: refreshExp - now,
  };
}

function verifyToken(config, token, kind) {
  const secret = kind === 'access' ? config.JWT_ACCESS_SECRET : config.JWT_REFRESH_SECRET;
  let claims;
  try {
    claims = jwt.verify(token, secret, {
      algorithms: [algorithm], issuer, audience: 'zeera-field-' + kind,
    });
  } catch {
    throw unauthorized();
  }
  if (claims.kind !== kind || !Number.isInteger(claims.exp) ||
      typeof claims.sid !== 'string' || typeof claims.sub !== 'string' ||
      !/^[a-f0-9]{24}$/.test(claims.sub)) {
    throw unauthorized();
  }
  return claims;
}

module.exports = { digest, issueTokens, verifyToken, sessionLifetime };
