import { createTransport } from "nodemailer";

export async function sendAccountEmail(
  to: string,
  subject: string,
  text: string,
) {
  if (process.env.RESEND_API_KEY) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.RESEND_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.UPBI_MAIL_FROM || "support@upbi.dev",
        to: [to],
        subject,
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
      throw new Error(
        "The configured email service could not deliver the message.",
      );
    return;
  }
  const smtp = process.env.SMTP_URL;
  const from = process.env.SMTP_FROM;
  if (!smtp || !from) throw new Error("Email delivery is unconfigured.");
  try {
    await createTransport(smtp).sendMail({ from, to, subject, text });
  } catch {
    throw new Error(
      "The configured email service could not deliver the message.",
    );
  }
}

export async function sendLoginEmail(email: string, url: string) {
  const text =
    "Use this link to sign in to your UPBI workspace. It expires in ten minutes.\n\n" +
    url;
  await sendAccountEmail(email, "Sign in to UPBI", text);
}
