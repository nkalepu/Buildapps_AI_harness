// Google sign-in through Chrome's built-in identity API.

export async function getToken(interactive = true) {
  const res = await chrome.identity.getAuthToken({ interactive });
  return typeof res === 'string' ? res : res?.token || null;
}

export async function dropToken(token) {
  if (!token) return;
  await chrome.identity.removeCachedAuthToken({ token });
}

// Signs out and revokes ShrinkBox's access to the Google account.
export async function signOut() {
  const token = await getToken(false).catch(() => null);
  if (!token) return;
  await dropToken(token);
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  } catch {
    // Revoking is best effort. The cached token is already removed.
  }
}
