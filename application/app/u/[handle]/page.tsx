import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCanonicalPublicProfile } from "../../../backend/services/profile/public-profile";
import { normalizeStrictHandle } from "../../../backend/services/profile/identity-engine";
import PublicProfilePageClient from "../../../frontend/features/community/public-profile-page-client";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ handle: string }>;
};

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { handle: raw } = await params;
  const normalized = normalizeStrictHandle(raw);
  if (!normalized) {
    return {
      title: "Profile Unavailable · Strategic Souls",
      robots: { index: false, follow: false },
    };
  }
  try {
    const { profile } = await getCanonicalPublicProfile(null, normalized, {
      viewAsPublic: true,
    });
    const title = `${profile.displayName} (@${profile.handle}) · Strategic Souls`;
    const descParts = [
      profile.foundingSoulBadge,
      profile.researcherDna,
      profile.deskStatus,
      profile.bio,
    ].filter(Boolean);
    const description =
      descParts.join(" · ").slice(0, 180) ||
      `Verified research dossier for @${profile.handle} on Strategic Souls.`;
    return {
      title,
      description,
      alternates: { canonical: `/u/@${profile.handle}` },
      openGraph: {
        type: "profile",
        title,
        description,
        url: `/u/@${profile.handle}`,
        siteName: "Strategic Souls",
        username: profile.handle,
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
      },
    };
  } catch {
    return {
      title: "Profile Unavailable · Strategic Souls",
      robots: { index: false, follow: false },
    };
  }
}

export default async function PublicProfileRoutePage({ params }: PageProps) {
  const { handle: raw } = await params;
  const normalized = normalizeStrictHandle(raw);
  if (!normalized) {
    notFound();
  }
  let loadedProfile = null;
  try {
    const { profile } = await getCanonicalPublicProfile(null, normalized, {
      viewAsPublic: true,
    });
    loadedProfile = profile;
  } catch {
    notFound();
  }
  return <PublicProfilePageClient profile={loadedProfile} />;
}
