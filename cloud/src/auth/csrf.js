const encoder = new TextEncoder();
let cachedSecret;
let cachedKey;

function getSigningKey(env) {
  if (!env.CSRF_SECRET) {
    throw new Error("Missing CSRF_SECRET");
  }

  if (!cachedKey || cachedSecret !== env.CSRF_SECRET) {
    cachedSecret = env.CSRF_SECRET;
    cachedKey = crypto.subtle.importKey(
      "raw",
      encoder.encode(cachedSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"]
    );
  }

  return cachedKey;
}

// Generate CSRF token
export async function createCsrfToken(request, env) {
  const jwt = request.headers.get(
    "Cf-Access-Jwt-Assertion"
  );

  if (!jwt) {
    throw new Error("Missing Access token");
  }

  const key = await getSigningKey(env);

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(jwt)
  );

  return Array.from(new Uint8Array(signature))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Verify browser write request
export async function verifyWriteRequest(request, env) {
  const origin = request.headers.get("Origin");

  if (origin !== new URL(request.url).origin) {
    return false;
  }

  const jwt = request.headers.get(
    "Cf-Access-Jwt-Assertion"
  );

  const csrf = request.headers.get("X-CSRF-Token");

  if (!jwt || !csrf || !/^[a-f0-9]{64}$/.test(csrf)) {
    return false;
  }

  const signature = Uint8Array.from(
    csrf.match(/../g),
    hex => parseInt(hex, 16)
  );

  const key = await getSigningKey(env);

  return crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    encoder.encode(jwt)
  );
}