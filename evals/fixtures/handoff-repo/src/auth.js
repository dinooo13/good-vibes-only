let cachedToken = null;

export async function getAccessToken(fetchFreshToken) {
  if (cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.value;
  }
  // TODO: coalesce concurrent callers behind one in-flight promise.
  cachedToken = await fetchFreshToken();
  return cachedToken.value;
}
