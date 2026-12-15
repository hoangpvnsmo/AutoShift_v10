
import { jwtVerify, createRemoteJWKSet } from "jose";

let jwks;
let cachedIssuer;

export async function authenticate(request, env) {
  const issuer = env.CF_ACCESS_TEAM_DOMAIN;
  const audience = env.CF_ACCESS_AUD;

  if (!issuer || !audience) {
    throw new Error("Missing Access configuration");
  }

  const token = request.headers.get(
    "Cf-Access-Jwt-Assertion"
  );

  if (!token) {
    return null;
  }

  if (!jwks || cachedIssuer !== issuer) {
    jwks = createRemoteJWKSet(
      new URL("/cdn-cgi/access/certs", issuer)
    );
    cachedIssuer = issuer;
  }

  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: issuer,
      audience: audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub", "email"]
    });

    if (
      typeof payload.email !== "string" ||
      !payload.email.trim()
    ) {
      return null;
    }

    return {
      email: payload.email.trim().toLowerCase(),
      subject: payload.sub
    };

  } catch {
    return null;
  }
}
