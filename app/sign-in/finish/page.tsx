import Link from "next/link";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInMethods, userSession } from "@/server/auth";
import { linkOpenAIUser } from "@/server/auth/openai";
import { SignInForm } from "../sign-in-form";
import "../identity.css";
export const dynamic = "force-dynamic";
export default async function FinishLink() {
  const user = await userSession(await headers());
  const cookie = (await cookies()).get("upbi_openai_link");
  const methods = { ...signInMethods(), chatgpt: false };
  async function confirm() {
    "use server";
    const session = await userSession(await headers()),
      jar = await cookies();
    const ticket = jar.get("upbi_openai_link")?.value;
    if (!session || !ticket) redirect("/sign-in?error=link");
    const target = await linkOpenAIUser(ticket, session.user.id);
    jar.delete("upbi_openai_link");
    redirect(target || "/sign-in?error=link");
  }
  return (
    <main className="identity-page">
      <section className="identity-panel">
        <Link className="identity-brand" href="/">
          <img src="/icon.svg" alt="" width="28" height="28" /> UPBI
        </Link>
        <h1>Link ChatGPT</h1>
        {!cookie ? (
          <Link href="/sign-in">Restart sign-in</Link>
        ) : user ? (
          <>
            <p>
              Use ChatGPT to sign in to {user.user.email} on this installation.
            </p>
            <form action={confirm}>
              <button className="id-button id-primary">
                Link to this account
              </button>
            </form>
          </>
        ) : Object.values(methods).some(Boolean) ? (
          <>
            <p>
              Verify your UPBI account before linking this ChatGPT identity.
            </p>
            <SignInForm methods={methods} target="/sign-in/finish" />
          </>
        ) : (
          <p>
            This identity needs a verified UPBI account. Ask your installation
            administrator to enable email sign-in or another identity provider.
          </p>
        )}
      </section>
    </main>
  );
}
