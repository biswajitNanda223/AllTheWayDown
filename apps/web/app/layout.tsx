export const metadata = { title: "AllTheWayDown" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en"><body style={{ fontFamily: "system-ui", maxWidth: 640, margin: "2rem auto" }}>{children}</body></html>
  );
}
