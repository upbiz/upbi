import type { Metadata } from "next";
import "./style.css";
import "./studio.css";
export const metadata: Metadata = {
  title: "UPBI · Company brain",
  description:
    "Owner workspace for the Universal Protocol for Business Intelligence.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
