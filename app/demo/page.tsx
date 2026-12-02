import { DemoWorkspace } from "@/ui/demo-workspace";
import { transaction } from "@/server/db";
import { bundledDemos, publicDemos } from "@/server/demo-content";
import "./demo.css";

export const metadata = {
  title: "Interactive workspace demo · UPBI",
  description:
    "Build a sample company graph and see how an assistant uses approved knowledge and Skills.",
};

export const dynamic = "force-dynamic";
export default async function DemoPage() {
  const samples = process.env.DATABASE_URL
    ? await transaction(publicDemos, true)
    : bundledDemos;
  return <DemoWorkspace samples={samples} />;
}
