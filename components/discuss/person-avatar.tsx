"use client";

import type { User } from "@supabase/supabase-js";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { Thread } from "@/lib/discussions";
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

/** Your account photo when you have one, otherwise a portrait photo chosen from the id. */
export function personPhoto(id: string | null, user: User) {
  const own = id === user.id ? (user.user_metadata?.avatar_url as string | undefined) : undefined;
  return own ?? portrait(id ?? "teammate");
}

// Seven faces for the threads, one each, oldest thread first.
const THREAD_PHOTOS = [
  "https://randomuser.me/api/portraits/women/85.jpg",
  ...[
    "photo-1599566150163-29194dcaad36",
    "photo-1535713875002-d1d0cf377fde",
    "photo-1580489944761-15a19d654956",
    "photo-1438761681033-6461ffad8d80",
    "photo-1472099645785-5658abf4ff4e",
    "photo-1544725176-7c40e5a71c5e",
  ].map((p) => `https://images.unsplash.com/${p}?auto=format&fit=crop&w=160&h=160&q=80`),
];

/**
 * The face of the person who started a thread, the same in its row and inside it: your account
 * photo when you started it and have one, otherwise the thread's own face from the seven.
 */
export function threadPhoto(thread: Thread, threads: Thread[], user: User) {
  const own = thread.created_by === user.id ? (user.user_metadata?.avatar_url as string | undefined) : undefined;
  if (own) return own;
  const oldestFirst = [...threads].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return THREAD_PHOTOS[Math.max(0, oldestFirst.findIndex((t) => t.id === thread.id)) % THREAD_PHOTOS.length];
}

/**
 * A person in Discuss: your account photo when you have one, otherwise a portrait photo
 * chosen from their user id. The same id always gives the same photo.
 */
export function PersonAvatar({ id, user, src, className }: { id: string | null; user: User; src?: string; className?: string }) {
  return (
    <Avatar data-testid="person-avatar" className={cn("ring-2 ring-white/10", className)}>
      <AvatarImage src={src ?? personPhoto(id, user)} alt="" className="object-cover" />
      <AvatarFallback className="bg-navy-800" />
    </Avatar>
  );
}
