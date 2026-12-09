export function extractHallToken(qrValue: string): string {
  const value = qrValue.trim();
  if (!value) {
    throw new Error("Enter or scan a hall QR value.");
  }

  try {
    const url = new URL(value);
    const token = url.searchParams.get("hall");
    if (token) {
      return token;
    }
  } catch {
    // A QR may contain the token directly instead of a URL.
  }

  if (value.startsWith("?")) {
    const token = new URLSearchParams(value.slice(1)).get("hall");
    if (token) {
      return token;
    }
  }
  return value;
}

export function removeHallTokenFromAddress(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("hall");
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}
