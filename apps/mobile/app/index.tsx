/** The single entry point: every session state has exactly one place to go. */
import { Redirect } from "expo-router";
import React from "react";

import { useSession } from "@/session/SessionContext";

export default function Entry() {
  const { status, onboarding } = useSession();
  if (status === "signedOut") return <Redirect href="/welcome" />;
  if (status === "quarantined") return <Redirect href="/quarantine" />;
  if (onboarding) return <Redirect href={`/onboarding/${onboarding}`} />;
  return <Redirect href="/home" />;
}
