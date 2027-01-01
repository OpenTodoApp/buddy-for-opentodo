import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import type { AccountStatus } from "./accountStatus";
import { forgetFiles } from "./noteDrafts";
import { ServerConnection } from "./ServerConnection";
import { UnlockAccount } from "./UnlockAccount";

/** Connecting an account, then unlocking it when it is end-to-end encrypted. */
export function AccountPage({ onConnected }: { onConnected: (message: string) => void }) {
  // Undefined until it is known.
  const [account, setAccount] = useState<AccountStatus | null | undefined>(undefined);
  const [other, setOther] = useState(false);

  const read = useCallback(async () => {
    const status = await invoke<AccountStatus | null>("get_account_status").catch(() => null);
    setAccount(status);
    return status;
  }, []);

  useEffect(() => void read(), [read]);

  if (account === undefined) return null;
  if (account?.locked && !other) {
    return <UnlockAccount account={account} onUnlocked={() => onConnected("Account unlocked.")} onOther={() => setOther(true)} />;
  }
  return (
    <ServerConnection
      onConnected={() => {
        // It may be another account.
        forgetFiles();
        void read().then((status) => {
          if (status?.locked) setOther(false);
          else onConnected("Account connected.");
        });
      }}
    />
  );
}
