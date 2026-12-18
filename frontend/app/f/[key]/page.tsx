import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CaptureForm } from "@/components/capture/capture-form";
import { PUBLIC_KEY_PATTERN } from "@/lib/capture/client";

// The key is the address, so keep it out of search results and out of Referer headers.
export const metadata: Metadata = {
  title: "Get in touch",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function HostedFormPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!PUBLIC_KEY_PATTERN.test(key)) notFound();
  return <CaptureForm publicKey={key} />;
}
