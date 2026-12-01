import Link from "next/link";
import { authConfigured, signInMethods } from "@/server/auth";
import { returnPath } from "@/server/auth/settings";
import {
  queryString,
  verifiedRequest,
  type PageSearch,
} from "@/server/auth/consent";
import { SignInForm } from "./sign-in-form";
import "./identity.css";
export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · UPBI" };
export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<PageSearch>;
}) {
  const params = await searchParams;
  const enabled = authConfigured();
  const methods = signInMethods();
  const query = queryString(params);
  const isOAuth = enabled && params.sig && (await verifiedRequest(query));
  const target = isOAuth
    ? "/sign-in/continue?" + query
    : returnPath(params.returnTo ?? params.next);
  return (
    <main className="identity-page">
      <div className="identity-top">
        <Link href="/" className="identity-brand">
          <img src="/icon.svg" alt="" width="28" height="28" /> UPBI
        </Link>
      </div>
      <section className="identity-panel">
        <h1>Sign in</h1>
        {params.error && (
          <p role="alert">Sign-in could not be completed. You can try again.</p>
        )}
        {enabled && Object.values(methods).some(Boolean) ? (
          <SignInForm methods={methods} target={target} />
        ) : (
          <>
            <p>This installation is waiting for a sign-in provider.</p>
            <Link className="id-button" href="/docs/self-host">
              Self-hosting guide
            </Link>
          </>
        )}
        <Link className="identity-footer" href="/?fresh=1">
          Explore the Daybreak demo
        </Link>
      </section>
    </main>
  );
}
