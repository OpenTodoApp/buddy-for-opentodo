export type AccountStatus = {
  serverOrigin: string;
  scope: string;
  /** End-to-end encrypted: the server holds the account's text only as ciphertext. */
  encrypted: boolean;
  /** Encrypted, and the key is not known yet. */
  locked: boolean;
  /** Whether the server reads Quick Add lines of an encrypted account, for their dates. */
  serverReadsLines: boolean;
};

/** Typed dates stay in the title: the server may not see the line that holds them. */
export function keepsLines(account: AccountStatus | null): boolean {
  return account !== null && account.encrypted && !account.serverReadsLines;
}
