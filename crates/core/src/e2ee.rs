//! The formats of OpenTodo's end-to-end encryption, as its own clients read and
//! write them (`docs/e2ee.md` of OpenTodo). Nothing here does any input or output.
//!
//! ```text
//! value  "enc:v1:" + base64url(nonce(12) || AES-256-GCM(text, aad))
//! aad    entity + "\0" + entity id + "\0" + field
//! value  "enc:v2:" + base64url(stamp(8) || nonce(12) || AES-256-GCM(text, aad))
//! aad    "opentodo/e2ee/v2\0" + entity + "\0" + entity id + "\0" + field + "\0" || stamp
//! ```
//!
//! The account key is random. The server holds it only wrapped (AES-KW), once under
//! the passphrase and once under the recovery key. OpenTodo's clients read both
//! formats and write v2, so this does too. From 1.34.1 their server refuses v1.
//! The stamp is when the value is written, in Unix milliseconds: the server takes
//! it as the time of that change.

use std::fmt;

use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

const PREFIX_V1: &str = "enc:v1:";
const PREFIX_V2: &str = "enc:v2:";
const KEY_BYTES: usize = 32;
const NONCE_BYTES: usize = 12;
const TAG_BYTES: usize = 16;
const STAMP_BYTES: usize = 8;
/// The largest integer a JavaScript number holds exactly.
const MAX_STAMP: u64 = (1 << 53) - 1;
const WRAPPED_BYTES: usize = KEY_BYTES + 8;
const KDF_PBKDF2_SHA256: u32 = 1;
const ITERATIONS: std::ops::RangeInclusive<u32> = 600_000..=10_000_000;
const RECOVERY_INFO: &[u8] = b"opentodo/e2ee/recovery-kek/v1";

const FILE_MAGIC: &[u8] = b"OTAT1";
const FILE_HEADER_BYTES: usize = 17;

/// The longest text OpenTodo's clients encrypt in one field, in bytes: its
/// ciphertext must fit the server's limit of 64 KiB for one value.
pub const MAX_TEXT_BYTES: usize = 48_000;

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    /// The value was not made with this key for this place, or was altered.
    Unreadable,
    WrongSecret,
    RecoveryKeyFormat,
    /// The server's key record asks for something OpenTodo's clients refuse too.
    KeyRecord,
    TooLong,
    /// The time to seal a value for is not one the format holds.
    Stamp,
    /// The system gave no random numbers.
    Random,
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Unreadable => "This text cannot be decrypted with your key.",
            Self::WrongSecret => "That passphrase or recovery key is not correct.",
            Self::RecoveryKeyFormat => "That is not a valid recovery key. Check it for typos.",
            Self::KeyRecord => {
                "The server sent an encryption key record that Buddy does not accept."
            }
            Self::TooLong => "This text is too long to encrypt. Shorten it and try again.",
            Self::Stamp => "This computer's date is not one OpenTodo accepts. Check the clock.",
            Self::Random => "The system could not provide the random numbers encryption needs.",
        })
    }
}

/// Whether a text looks like an encrypted value, of this or a later format.
pub fn is_envelope(value: &str) -> bool {
    let Some((version, body)) = value
        .strip_prefix("enc:v")
        .and_then(|rest| rest.split_once(':'))
    else {
        return false;
    };
    !version.is_empty()
        && version.bytes().all(|byte| byte.is_ascii_digit())
        && body.len() >= 38
        && body
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// The key every text of an account is encrypted with. It is wiped when dropped
/// and has no `Debug`, so that it cannot be printed.
#[derive(Zeroize, ZeroizeOnDrop)]
pub struct AccountKey([u8; KEY_BYTES]);

impl AccountKey {
    /// For the system's credential store only.
    pub fn to_text(&self) -> Zeroizing<String> {
        Zeroizing::new(URL_SAFE_NO_PAD.encode(self.0))
    }

    pub fn from_text(text: &str) -> Option<Self> {
        let bytes = Zeroizing::new(URL_SAFE_NO_PAD.decode(text).ok()?);
        Self::from_bytes(&bytes)
    }

    fn from_bytes(bytes: &[u8]) -> Option<Self> {
        bytes.try_into().ok().map(Self)
    }

    fn cipher(&self) -> Aes256Gcm {
        Aes256Gcm::new(&self.0.into())
    }

    /// Encrypts one text for the one field that may hold it, as written at `stamp`.
    pub fn seal(
        &self,
        stamp: u64,
        entity: &str,
        id: &str,
        field: &str,
        text: &str,
    ) -> Result<String, Error> {
        if text.len() > MAX_TEXT_BYTES {
            return Err(Error::TooLong);
        }
        let mut nonce = [0; NONCE_BYTES];
        getrandom::fill(&mut nonce).map_err(|_| Error::Random)?;
        self.seal_with_nonce(nonce, stamp, entity, id, field, text)
    }

    fn seal_with_nonce(
        &self,
        nonce: [u8; NONCE_BYTES],
        stamp: u64,
        entity: &str,
        id: &str,
        field: &str,
        text: &str,
    ) -> Result<String, Error> {
        if !(1..=MAX_STAMP).contains(&stamp) {
            return Err(Error::Stamp);
        }
        let stamp = stamp.to_be_bytes();
        let sealed = self
            .cipher()
            .encrypt(
                &nonce.into(),
                Payload {
                    msg: text.as_bytes(),
                    aad: &stamped_place(entity, id, field, &stamp),
                },
            )
            .map_err(|_| Error::TooLong)?;
        let mut body = stamp.to_vec();
        body.extend(nonce);
        body.extend(sealed);
        Ok(format!("{PREFIX_V2}{}", URL_SAFE_NO_PAD.encode(body)))
    }

    /// Decrypts one value. A v2 value is authentic together with its stamp, but
    /// whether it is the latest cannot be told: the REST API does not say when
    /// the stored value was written.
    pub fn open(&self, entity: &str, id: &str, field: &str, value: &str) -> Result<String, Error> {
        let (body, stamp_bytes) = if let Some(body) = value.strip_prefix(PREFIX_V1) {
            (body, 0)
        } else if let Some(body) = value.strip_prefix(PREFIX_V2) {
            (body, STAMP_BYTES)
        } else {
            return Err(Error::Unreadable);
        };
        let body = URL_SAFE_NO_PAD
            .decode(body)
            .map_err(|_| Error::Unreadable)?;
        if body.len() < stamp_bytes + NONCE_BYTES + TAG_BYTES {
            return Err(Error::Unreadable);
        }
        let (stamp, rest) = body.split_at(stamp_bytes);
        let (nonce, sealed) = rest.split_at(NONCE_BYTES);
        let aad = if stamp.is_empty() {
            place(entity, id, field)
        } else {
            if !(1..=MAX_STAMP).contains(&number(stamp)) {
                return Err(Error::Unreadable);
            }
            stamped_place(entity, id, field, stamp)
        };
        let text = self.decrypt(nonce, sealed, &aad)?;
        String::from_utf8(text).map_err(|_| Error::Unreadable)
    }

    fn decrypt(&self, nonce: &[u8], sealed: &[u8], aad: &[u8]) -> Result<Vec<u8>, Error> {
        let nonce: [u8; NONCE_BYTES] = nonce.try_into().map_err(|_| Error::Unreadable)?;
        self.cipher()
            .decrypt(&nonce.into(), Payload { msg: sealed, aad })
            .map_err(|_| Error::Unreadable)
    }

    /// Decrypts an attached file, whose chunks are bound to the attachment, to
    /// their order, and to the end of the file. Nothing is returned unless every
    /// chunk is authentic.
    pub fn open_file(&self, attachment_id: &str, file: &[u8]) -> Result<Vec<u8>, Error> {
        if file.len() < FILE_HEADER_BYTES + TAG_BYTES || !file.starts_with(FILE_MAGIC) {
            return Err(Error::Unreadable);
        }
        let (header, body) = file.split_at(FILE_HEADER_BYTES);
        let chunk = header[5..9]
            .iter()
            .fold(0_usize, |size, byte| size << 8 | usize::from(*byte));
        if chunk == 0 {
            return Err(Error::Unreadable);
        }
        let mut aad = format!("attachment\0{attachment_id}\0").into_bytes();
        aad.extend(header);
        let chunks = body.chunks(chunk.saturating_add(TAG_BYTES));
        let last = chunks.len() - 1;
        let mut plain = Vec::with_capacity(body.len());
        for (index, sealed) in chunks.enumerate() {
            let number = u32::try_from(index).map_err(|_| Error::Unreadable)?;
            let [0, high, middle, low] = number.to_be_bytes() else {
                return Err(Error::Unreadable);
            };
            let mut nonce = [0; NONCE_BYTES];
            nonce[..8].copy_from_slice(&header[9..]);
            nonce[8..].copy_from_slice(&[high, middle, low, u8::from(index == last)]);
            plain.extend(self.decrypt(&nonce, sealed, &aad)?);
        }
        Ok(plain)
    }
}

/// Whether a downloaded file is an encrypted one.
pub fn is_encrypted_file(file: &[u8]) -> bool {
    file.starts_with(FILE_MAGIC)
}

fn place(entity: &str, id: &str, field: &str) -> Vec<u8> {
    format!("{entity}\0{id}\0{field}").into_bytes()
}

fn stamped_place(entity: &str, id: &str, field: &str, stamp: &[u8]) -> Vec<u8> {
    let mut aad = b"opentodo/e2ee/v2\0".to_vec();
    aad.extend(place(entity, id, field));
    aad.push(0);
    aad.extend(stamp);
    aad
}

/// A big-endian number of at most eight bytes.
fn number(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .fold(0, |value, byte| value << 8 | u64::from(*byte))
}

/// When a v2 value says it was written.
pub fn stamp_of(value: &str) -> Option<u64> {
    let body = URL_SAFE_NO_PAD
        .decode(value.strip_prefix(PREFIX_V2)?)
        .ok()?;
    body.get(..STAMP_BYTES).map(number)
}

/// What the server keeps of the account key: `GET /api/v1/encryption/keys`.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyRecord {
    kdf: u32,
    salt: String,
    iterations: u32,
    wrapped_by_passphrase: String,
    wrapped_by_recovery: String,
}

impl KeyRecord {
    /// Unwraps the account key with the passphrase or the recovery key, whichever
    /// was typed. It takes a noticeable moment, on purpose.
    pub fn unlock(&self, secret: &str) -> Result<AccountKey, Error> {
        // A record asking for less work would make the passphrase easy to guess,
        // and one asking for far more would hang the app.
        if self.kdf != KDF_PBKDF2_SHA256 || !ITERATIONS.contains(&self.iterations) {
            return Err(Error::KeyRecord);
        }
        if looks_like_recovery_key(secret) {
            self.unlock_with_recovery_key(secret)
        } else {
            self.unlock_with_passphrase(secret)
        }
    }

    fn unlock_with_passphrase(&self, passphrase: &str) -> Result<AccountKey, Error> {
        let salt = URL_SAFE_NO_PAD
            .decode(&self.salt)
            .map_err(|_| Error::KeyRecord)?;
        let passphrase = Zeroizing::new(passphrase.nfc().collect::<String>());
        let mut wrapping = Zeroizing::new([0; KEY_BYTES]);
        pbkdf2::pbkdf2_hmac::<Sha256>(
            passphrase.as_bytes(),
            &salt,
            self.iterations,
            wrapping.as_mut(),
        );
        unwrap(&wrapping, &self.wrapped_by_passphrase)
    }

    fn unlock_with_recovery_key(&self, text: &str) -> Result<AccountKey, Error> {
        let raw = parse_recovery_key(text)?;
        let mut wrapping = Zeroizing::new([0; KEY_BYTES]);
        hkdf::Hkdf::<Sha256>::new(Some(&[0; 32]), raw.as_ref())
            .expand(RECOVERY_INFO, wrapping.as_mut())
            .map_err(|_| Error::KeyRecord)?;
        unwrap(&wrapping, &self.wrapped_by_recovery)
    }
}

/// RFC 3394, whose integrity check fails for a wrong wrapping key.
fn unwrap(wrapping: &[u8; KEY_BYTES], wrapped: &str) -> Result<AccountKey, Error> {
    let wrapped = URL_SAFE_NO_PAD
        .decode(wrapped)
        .ok()
        .filter(|bytes| bytes.len() == WRAPPED_BYTES)
        .ok_or(Error::KeyRecord)?;
    let mut key = Zeroizing::new([0; KEY_BYTES]);
    aes_kw::KwAes256::new(&(*wrapping).into())
        .unwrap_key(&wrapped, key.as_mut())
        .map_err(|_| Error::WrongSecret)?;
    AccountKey::from_bytes(key.as_ref()).ok_or(Error::KeyRecord)
}

/// Fourteen groups of four, as OpenTodo shows it.
fn looks_like_recovery_key(text: &str) -> bool {
    let groups: Vec<&str> = text.trim().split('-').collect();
    groups.len() == 14
        && groups
            .iter()
            .all(|group| group.len() == 4 && group.bytes().all(|byte| byte.is_ascii_alphanumeric()))
}

/// Base32 of the key, then four characters of its SHA-256. Easily confused digits
/// read as the letters they resemble.
fn parse_recovery_key(text: &str) -> Result<Zeroizing<Vec<u8>>, Error> {
    let mut bits = 0_u32;
    let mut held = 0;
    let mut values = Zeroizing::new(Vec::with_capacity(56));
    for character in text.chars().filter(|c| !c.is_whitespace() && *c != '-') {
        values.push(match character.to_ascii_uppercase() {
            '0' => 14,
            '1' => 8,
            '8' => 1,
            letter @ 'A'..='Z' => letter as u8 - b'A',
            digit @ '2'..='7' => digit as u8 - b'2' + 26,
            _ => return Err(Error::RecoveryKeyFormat),
        });
    }
    if values.len() != 56 {
        return Err(Error::RecoveryKeyFormat);
    }
    let mut raw = Zeroizing::new(Vec::with_capacity(33));
    for value in &values[..52] {
        bits = bits << 5 | u32::from(*value);
        held += 5;
        if held >= 8 {
            held -= 8;
            raw.push((bits >> held) as u8);
            bits &= (1 << held) - 1;
        }
    }
    let digest = Sha256::digest(raw.as_slice());
    let sum = u32::from_be_bytes([0, digest[0], digest[1], digest[2]]) >> 4;
    let typed = values[52..]
        .iter()
        .fold(0, |sum, value| sum << 5 | u32::from(*value));
    // The key's last character carries four spare bits, which must be zero.
    if raw.len() != KEY_BYTES || bits != 0 || sum != typed {
        return Err(Error::RecoveryKeyFormat);
    }
    Ok(raw)
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    /// OpenTodo's own known answers (`web/src/lib/e2ee.vectors.json`), which its
    /// browser and Go clients are tested against.
    fn vectors() -> Value {
        serde_json::from_str(include_str!("../tests/e2ee.vectors.json")).unwrap()
    }

    fn hex(value: &Value) -> Vec<u8> {
        let text = value.as_str().unwrap();
        (0..text.len())
            .step_by(2)
            .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
            .collect()
    }

    fn key(value: &Value) -> AccountKey {
        AccountKey::from_bytes(&hex(value)).unwrap()
    }

    fn text<'a>(case: &'a Value, name: &str) -> &'a str {
        case[name].as_str().unwrap()
    }

    fn open(case: &Value) -> Result<String, Error> {
        key(&case["key"]).open(
            text(case, "entity"),
            text(case, "entityId"),
            text(case, "field"),
            text(case, "value"),
        )
    }

    fn record(passphrase: &str, recovery: &str, salt: &[u8], iterations: u32) -> KeyRecord {
        KeyRecord {
            kdf: KDF_PBKDF2_SHA256,
            salt: URL_SAFE_NO_PAD.encode(salt),
            iterations,
            wrapped_by_passphrase: passphrase.into(),
            wrapped_by_recovery: recovery.into(),
        }
    }

    #[test]
    fn reads_and_writes_the_known_values() {
        // Version 1 is still read, and no longer written.
        for case in vectors()["content"].as_array().unwrap() {
            assert_eq!(open(case).unwrap(), text(case, "plaintext"));
        }
        for case in vectors()["contentV2"].as_array().unwrap() {
            assert_eq!(open(case).unwrap(), text(case, "plaintext"));
            let nonce = hex(&case["nonce"]).try_into().unwrap();
            let stamp = case["stamp"].as_u64().unwrap();
            let sealed = key(&case["key"])
                .seal_with_nonce(
                    nonce,
                    stamp,
                    text(case, "entity"),
                    text(case, "entityId"),
                    text(case, "field"),
                    text(case, "plaintext"),
                )
                .unwrap();
            assert_eq!(sealed, text(case, "value"));
            assert_eq!(stamp_of(&sealed), Some(stamp));
        }
    }

    #[test]
    fn refuses_values_altered_or_moved() {
        for case in vectors()["refusedV2"].as_array().unwrap() {
            // A replayed value is authentic; only the operation's time tells.
            let replayed = text(case, "reason") == "mismatch";
            assert_eq!(open(case).is_ok(), replayed, "{}", text(case, "name"));
        }
        let vectors = vectors();
        let case = &vectors["content"][0];
        let key = key(&case["key"]);
        let value = text(case, "value");
        assert!(key.open("task", "t1", "title", value).is_ok());
        assert!(key.open("task", "t2", "title", value).is_err());
        assert!(key.open("task", "t1", "description", value).is_err());
        assert!(key.open("note", "t1", "title", value).is_err());
        assert!(key.open("task", "t1", "title", "Dentist").is_err());
        assert!(key.open("task", "t1", "title", "enc:v1:").is_err());
    }

    #[test]
    fn seals_with_a_new_nonce_each_time_and_within_the_limit() {
        let key = AccountKey([7; KEY_BYTES]);
        let first = key.seal(1, "task", "t1", "title", "Café 🦷").unwrap();
        assert_ne!(
            first,
            key.seal(1, "task", "t1", "title", "Café 🦷").unwrap()
        );
        assert!(is_envelope(&first));
        assert_eq!(key.open("task", "t1", "title", &first).unwrap(), "Café 🦷");
        let long = "a".repeat(MAX_TEXT_BYTES);
        assert!(key.seal(1, "task", "t1", "title", &long).unwrap().len() < 65_534);
        assert_eq!(key.seal(0, "task", "t1", "title", "a"), Err(Error::Stamp));
        assert_eq!(
            key.seal(MAX_STAMP + 1, "task", "t1", "title", "a"),
            Err(Error::Stamp)
        );
        assert_eq!(
            key.seal(1, "task", "t1", "title", &(long + "a")),
            Err(Error::TooLong)
        );
    }

    #[test]
    fn unlocks_with_the_known_passphrase_and_recovery_key() {
        let vectors = vectors();
        let (by_passphrase, by_recovery) = (&vectors["passphrase"], &vectors["recovery"]);
        let record = record(
            text(by_passphrase, "wrapped"),
            text(by_recovery, "wrapped"),
            &hex(&by_passphrase["salt"]),
            by_passphrase["iterations"].as_u64().unwrap() as u32,
        );
        let passphrase = text(by_passphrase, "passphrase");
        let unlocked = record.unlock_with_passphrase(passphrase).unwrap();
        assert_eq!(unlocked.0.to_vec(), hex(&by_passphrase["accountKey"]));
        assert!(record.unlock_with_passphrase("wrong horse").err() == Some(Error::WrongSecret));

        let typed = text(by_recovery, "text");
        assert!(looks_like_recovery_key(typed));
        assert!(!looks_like_recovery_key(passphrase));
        let unlocked = record.unlock_with_recovery_key(typed).unwrap();
        assert_eq!(unlocked.0.to_vec(), hex(&by_recovery["accountKey"]));
        let lower = typed.to_lowercase().replace('-', " ");
        assert!(record.unlock_with_recovery_key(&lower).is_ok());
        let typo = typed.replacen('Q', "R", 1);
        assert!(record.unlock_with_recovery_key(&typo).err() == Some(Error::RecoveryKeyFormat));
        // The vector's thousand iterations are below what a real record may ask for.
        assert!(record.unlock(passphrase).err() == Some(Error::KeyRecord));
    }

    #[test]
    fn the_key_survives_the_credential_store() {
        let key = AccountKey([9; KEY_BYTES]);
        assert_eq!(AccountKey::from_text(&key.to_text()).unwrap().0, key.0);
        assert!(AccountKey::from_text("short").is_none());
    }

    #[test]
    fn opens_the_known_file_and_refuses_a_cut_one() {
        let vectors = vectors();
        let case = &vectors["file"];
        let key = key(&case["key"]);
        let file = hex(&case["envelope"]);
        assert!(is_encrypted_file(&file));
        assert_eq!(
            key.open_file("a1", &file).unwrap(),
            text(case, "plaintext").as_bytes()
        );
        assert!(key.open_file("a2", &file).is_err());
        assert!(key.open_file("a1", &file[..file.len() - 1]).is_err());
        // The last chunk removed whole: the one before it is not marked as last.
        assert!(key
            .open_file("a1", &file[..FILE_HEADER_BYTES + 64])
            .is_err());
        assert!(key.open_file("a1", b"OTAT1").is_err());
    }

    #[test]
    fn tells_an_encrypted_value_from_text() {
        assert!(!is_envelope("enc:v1:short"));
        assert!(!is_envelope("enc: the encoder"));
        assert!(is_envelope(&format!("enc:v3:{}", "A".repeat(40))));
    }
}
