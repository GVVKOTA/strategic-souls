"use client";
import { useState, type FormEvent } from "react";

const CATEGORIES = [
  "Bug Report",
  "Feature Request",
  "Data Question",
  "General",
] as const;

export default function ContactForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [category, setCategory] =
    useState<(typeof CATEGORIES)[number]>("General");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    const cleanMsg = message.trim();
    if (cleanName.length < 2) {
      setError("Please enter your name (at least 2 characters).");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (cleanMsg.length < 10) {
      setError("Please enter at least 10 characters describing your inquiry.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          category,
          message: cleanMsg,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        id?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(
          payload.error ||
            "Could not send your message. Please email strategicsoulsgvv@gmail.com.",
        );
        return;
      }
      setSubmittedId(payload.id ?? "received");
      setName("");
      setEmail("");
      setMessage("");
    } catch {
      setError(
        "Network error submitting the form. You can email strategicsoulsgvv@gmail.com directly.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (submittedId) {
    return (
      <div
        role="status"
        style={{
          padding: "18px 20px",
          borderRadius: 12,
          border: "1px solid rgba(16, 185, 129, 0.4)",
          background: "rgba(16, 185, 129, 0.08)",
          display: "grid",
          gap: 10,
        }}
      >
        <strong style={{ color: "#E8EDF2", fontSize: "1rem" }}>
          Message received
        </strong>
        <p style={{ margin: 0, color: "#CAD3DC", lineHeight: 1.6 }}>
          Thanks for reaching out to Global Vertex Vectors. Reference ID:{" "}
          <code style={{ fontFamily: '"IBM Plex Mono", monospace' }}>
            {submittedId}
          </code>
          .
        </p>
        <div>
          <button
            type="button"
            className="x1-secondary"
            onClick={() => setSubmittedId(null)}
          >
            Send another message
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      noValidate
      style={{ display: "grid", gap: 14, marginTop: 12 }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 12,
        }}
      >
        <label style={{ display: "grid", gap: 6, color: "#CAD3DC" }}>
          <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>Name</span>
          <input
            type="text"
            name="name"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name or @handle"
            style={{
              minHeight: 44,
              padding: "10px 12px",
              borderRadius: 9,
              border: "1px solid #2b323e",
              background: "#12151b",
              color: "#E8EDF2",
              fontSize: "1rem",
            }}
          />
        </label>
        <label style={{ display: "grid", gap: 6, color: "#CAD3DC" }}>
          <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>Email</span>
          <input
            type="email"
            name="email"
            required
            maxLength={160}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            style={{
              minHeight: 44,
              padding: "10px 12px",
              borderRadius: 9,
              border: "1px solid #2b323e",
              background: "#12151b",
              color: "#E8EDF2",
              fontSize: "1rem",
            }}
          />
        </label>
      </div>

      <label style={{ display: "grid", gap: 6, color: "#CAD3DC" }}>
        <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>Category</span>
        <select
          name="category"
          value={category}
          onChange={(e) =>
            setCategory(e.target.value as (typeof CATEGORIES)[number])
          }
          style={{
            minHeight: 44,
            padding: "10px 12px",
            borderRadius: 9,
            border: "1px solid #2b323e",
            background: "#12151b",
            color: "#E8EDF2",
            fontSize: "1rem",
          }}
        >
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </label>

      <label style={{ display: "grid", gap: 6, color: "#CAD3DC" }}>
        <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>Message</span>
        <textarea
          name="message"
          required
          rows={5}
          maxLength={2500}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Share details of the bug, feature idea, or data question. Never include passwords or private credentials."
          style={{
            padding: "10px 12px",
            borderRadius: 9,
            border: "1px solid #2b323e",
            background: "#12151b",
            color: "#E8EDF2",
            fontSize: "1rem",
            lineHeight: 1.5,
            resize: "vertical",
          }}
        />
      </label>

      {error && (
        <p
          role="alert"
          style={{
            margin: 0,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid rgba(245, 158, 11, 0.45)",
            background: "rgba(245, 158, 11, 0.1)",
            color: "#FCD34D",
            fontSize: "0.88rem",
          }}
        >
          {error}
        </p>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button
          type="submit"
          disabled={busy}
          className="primary"
          style={{
            minHeight: 44,
            padding: "10px 18px",
            borderRadius: 9,
            cursor: busy ? "wait" : "pointer",
            fontWeight: 600,
          }}
        >
          {busy ? "Sending…" : "Send Message"}
        </button>
        <span style={{ fontSize: "0.82rem", color: "#A7B1BC" }}>
          Rate-limited to prevent spam · Direct replies via email
        </span>
      </div>
    </form>
  );
}
