"use client";
import { useState } from "react";

export function ContactForm({ strings }: { strings: { submit: string; sending: string; ok: string; fail: string } }) {
  const [state, setState] = useState<"idle" | "sending" | "ok" | "error">("idle");
  const [message, setMessage] = useState("");
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setState("sending");
    try {
      const res = await fetch("/api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: (form.elements.namedItem("email") as HTMLInputElement).value, message: (form.elements.namedItem("message") as HTMLTextAreaElement).value }) });
      if (!res.ok) throw new Error(String(res.status));
      setState("ok");
      setMessage("");
    } catch {
      setState("error");
    }
  }
  return (
    <form data-shipsite-contact onSubmit={onSubmit}>
      <label htmlFor="contact-email">Your email</label>
      <input id="contact-email" name="email" type="email" required autoComplete="email" />
      <label htmlFor="contact-message">Message</label>
      <textarea id="contact-message" name="message" rows={6} required value={message} onChange={(e) => setMessage(e.target.value)} />
      <button type="submit" aria-busy={state === "sending"} disabled={state === "sending"}>
        {state === "sending" ? strings.sending : strings.submit}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {state === "ok" ? strings.ok : state === "error" ? strings.fail : ""}
      </p>
    </form>
  );
}
