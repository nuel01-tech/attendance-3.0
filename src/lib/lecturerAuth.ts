export async function getLecturerAuthEmail(lecturerIdentifier: string): Promise<string> {
  const normalizedIdentifier = lecturerIdentifier.trim().toUpperCase();
  if (!normalizedIdentifier || normalizedIdentifier.length > 40) {
    throw new Error("Enter a valid lecturer ID.");
  }

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalizedIdentifier),
  );
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `lecturer-${hash.slice(0, 48)}@login.invalid`;
}
