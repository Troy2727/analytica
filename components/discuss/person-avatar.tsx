"use client";

import type { User } from "@supabase/supabase-js";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

/** A stable number from a user id, so the same person always gets the same photo. */
function hash(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

/** A portrait photo for someone without their own (randomuser.me's portrait set, picked by user id). */
function portrait(id: string) {
  const h = hash(id);
  return `https://randomuser.me/api/portraits/${h % 2 ? "women" : "men"}/${h % 100}.jpg`;
}

/**
 * A person in Discuss: your account photo when you have one, otherwise a portrait photo
 * chosen from their user id. The same id always gives the same photo.
 */
export function PersonAvatar({ id, user, className }: { id: string | null; user: User; className?: string }) {
  const own = id === user.id ? (user.user_metadata?.avatar_url as string | undefined) : undefined;
  return (
    <Avatar data-testid="person-avatar" className={cn("ring-2 ring-white/10", className)}>
      <AvatarImage src={own ?? portrait(id ?? "teammate")} alt="" className="object-cover" />
      <AvatarFallback className="bg-navy-800" />
    </Avatar>
  );
}
