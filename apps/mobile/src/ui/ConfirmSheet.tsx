import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import React, { useEffect, useRef, useState } from "react";

import { ApiError } from "@/api/client";

import { Button, ErrorText, Sheet, SummaryRows } from "./components";

/**
 * "Review, then confirm". One idempotency key lives as long as the sheet is open, so
 * pressing again after a network error can never pay twice.
 */
export function ConfirmSheet({ visible, title = "Confirmation", rows, confirmLabel = "Confirmer", onClose, onConfirm, children }: {
  visible: boolean; title?: string; rows: [string, string][]; confirmLabel?: string; onClose: () => void;
  onConfirm: (idempotencyKey: string) => Promise<void>; children?: React.ReactNode;
}) {
  const key = useRef(Crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (visible) {
      key.current = Crypto.randomUUID();
      setError(null);
    }
  }, [visible]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(key.current);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const needsFace = error instanceof ApiError && error.code === "face_check_required";
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <SummaryRows rows={rows} />
      {children}
      <ErrorText error={error} />
      {needsFace && (
        <Button label="Vérifier mon visage" icon="face" variant="soft" style={{ marginBottom: 10 }}
          onPress={() => { onClose(); router.push("/face"); }} />
      )}
      <Button label={confirmLabel} onPress={confirm} loading={busy} style={{ marginTop: 12 }} />
    </Sheet>
  );
}
