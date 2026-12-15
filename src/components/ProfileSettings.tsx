import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { coverSquare, initialOf, nameToSend } from "./profileModel";

type Profile = { userId: string; name: string; avatarVersion: number };

const SIZE = 256;
const MAX_BYTES = 512 * 1024;

function setDialogOpen(open: boolean) {
  return invoke("set_capture_dialog", { open }).catch(() => undefined);
}

/** A picture as OpenTodo takes it: a 256 × 256 square, PNG or, when that is too large, JPEG. */
async function squarePicture(file: File): Promise<Uint8Array> {
  const image = await createImageBitmap(file);
  const { x, y, size } = coverSquare(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  canvas.getContext("2d")?.drawImage(image, x, y, size, size, 0, 0, SIZE, SIZE);
  image.close();
  const blobOf = (type: string, quality?: number) =>
    new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
  const png = await blobOf("image/png");
  const blob = png && png.size <= MAX_BYTES ? png : await blobOf("image/jpeg", 0.9);
  if (!blob || blob.size > MAX_BYTES) throw new Error("That picture is too large.");
  return new Uint8Array(await blob.arrayBuffer());
}

/** Your name and picture in OpenTodo, with a way to change them. */
export function ProfileSettings() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const show = (next: Profile) => {
    setProfile(next);
    setName(next.name);
  };

  // The picture is read again whenever its version changes, and released with the page.
  useEffect(() => {
    if (!profile || profile.avatarVersion === 0) { setPicture(null); return; }
    let url: string | null = null;
    let current = true;
    void invoke<ArrayBuffer>("profile_picture", { userId: profile.userId, version: profile.avatarVersion })
      .then((bytes) => {
        if (!current) return;
        url = URL.createObjectURL(new Blob([bytes]));
        setPicture(url);
      })
      .catch(() => current && setPicture(null));
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
  }, [profile?.userId, profile?.avatarVersion]);

  useEffect(() => {
    void invoke<Profile>("get_profile").then(show).catch((reason) => setError(typeof reason === "string" ? reason : "Could not read your profile."));
  }, []);

  useEffect(() => {
    const element = input.current;
    const closed = () => void setDialogOpen(false);
    element?.addEventListener("cancel", closed);
    return () => element?.removeEventListener("cancel", closed);
  }, []);

  const run = async (work: () => Promise<Profile>, fallback: string) => {
    setBusy(true);
    setError("");
    try {
      show(await work());
    } catch (reason) {
      setError(typeof reason === "string" ? reason : reason instanceof Error ? reason.message : fallback);
    } finally {
      setBusy(false);
    }
  };

  if (!profile) return error ? <p role="alert" className="capture-inline-error">{error}</p> : null;

  const toSend = nameToSend(name);
  const renamed = toSend !== null && toSend !== profile.name;
  const saveName = () => void run(() => invoke<Profile>("set_profile_name", { name: toSend }), "Could not change your name.");

  return (
    <section className="shortcut-setting profile-setting" aria-labelledby="profile-title">
      <div>
        <h2 id="profile-title">Your profile</h2>
        <p>Your name and picture in OpenTodo, as teammates see them. Your e-mail address is changed in OpenTodo.</p>
        <div className="profile-row">
          <span className="profile-avatar" aria-hidden="true">
            {picture ? <img src={picture} alt="" /> : initialOf(profile.name)}
          </span>
          <input
            className="picker-input"
            type="text"
            aria-label="Name"
            value={name}
            maxLength={80}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && renamed && !event.nativeEvent.isComposing) {
                event.preventDefault();
                saveName();
              }
            }}
          />
        </div>
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
      </div>
      <div className="settings-actions">
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void setDialogOpen(false);
            if (!file) return;
            void run(async () => invoke<Profile>("set_profile_picture", await squarePicture(file)), "Could not change your picture.");
          }}
        />
        <button type="button" disabled={busy || !renamed} onClick={saveName}>Save name</button>
        <button type="button" disabled={busy} onClick={async () => { await setDialogOpen(true); input.current?.click(); }}>
          {profile.avatarVersion > 0 ? "Change picture" : "Add a picture"}
        </button>
        {profile.avatarVersion > 0 && (
          <button type="button" disabled={busy} onClick={() => void run(() => invoke<Profile>("remove_profile_picture"), "Could not remove your picture.")}>
            Remove picture
          </button>
        )}
      </div>
    </section>
  );
}
