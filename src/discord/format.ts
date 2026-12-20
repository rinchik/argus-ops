/**
 * Channel-facing text formatting.
 *
 * Discord hard-limits plain messages to 2000 characters (5000 with nitro
 * embeds, which we do not use). We chunk on soft boundaries and never send
 * raw reasoning or tool output — the task engine only hands us final text,
 * errors, and sanitized progress lines.
 */

export const DISCORD_MESSAGE_LIMIT = 2000;

/**
 * Split text into Discord-safe chunks, preferring paragraph and line
 * boundaries. A continuation marker keeps long outputs readable.
 */
export function chunkMessage(text: string, limit = DISCORD_MESSAGE_LIMIT): string[] {
  if (text.length <= limit) return [text];
  // Reserve room for the "(n/m)\n" continuation marker so chunks stay legal.
  const bodyLimit = limit - 12;
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    if (remaining.length <= bodyLimit) {
      chunks.push(remaining);
      break;
    }
    let cut = remaining.lastIndexOf('\n\n', bodyLimit);
    if (cut < bodyLimit * 0.5) cut = remaining.lastIndexOf('\n', bodyLimit);
    if (cut < bodyLimit * 0.5) cut = remaining.lastIndexOf(' ', bodyLimit);
    if (cut < bodyLimit * 0.5) cut = bodyLimit;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).replace(/^\s+/, '');
  }
  return chunks.map((chunk, index) => `(${index + 1}/${chunks.length})\n${chunk}`);
}
