"use client";

import type { User } from "@supabase/supabase-js";
import Picture from "boring-avatars";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

/** Brand blues and emeralds; no navy, which would vanish into the navy panel. */
const COLORS = ["#2563eb", "#60a5fa", "#bfdbfe", "#10b981", "#6ee7b7"];

/**
 * A person in Discuss: your account photo when you have one, otherwise a picture generated from
 * their user id. The same id always gives the same picture, so each teammate stays recognizable.
 */
export function PersonAvatar({ id, user, className }: { id: string | null; user: User; className?: string }) {
  const photo = id === user.id ? user.user_metadata?.avatar_url : undefined;
  return (
    <Avatar data-testid="person-avatar" className={className}>
      {photo && <AvatarImage src={photo} alt="" />}
      <AvatarFallback className="bg-transparent">
        <Picture name={id ?? "teammate"} variant="beam" colors={COLORS} size="100%" aria-hidden />
      </AvatarFallback>
    </Avatar>
  );
}
