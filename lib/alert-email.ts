// An alert's Discord embed as an email: same title, text, fields and link.

import type { APIEmbed } from "discord-api-types/v10";
import { simpleEmail } from "@/lib/email";

/** Discord markdown the embeds use (**bold**, `code`, [text](url)) as plain text. */
export const plain = (text: string) => text.replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");

export function alertEmail(embed: APIEmbed): { subject: string; html: string; text: string } {
  const heading = plain(embed.title ?? "Analytica alert");
  return {
    subject: heading,
    ...simpleEmail({
      heading,
      lines: (embed.description ? plain(embed.description).split("\n") : []).filter((line) => line.trim()),
      rows: (embed.fields ?? []).map((f) => [plain(f.name), plain(f.value)] as [string, string]),
      button: embed.url ? { label: "Open in Analytica", url: embed.url } : undefined,
    }),
  };
}
