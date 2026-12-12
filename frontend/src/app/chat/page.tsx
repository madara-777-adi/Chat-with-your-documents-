import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ChatExperience } from "./ChatExperience";

export default async function ChatPage() {
  const token = (await cookies()).get("auth_token")?.value;
  if (!token) {
    redirect("/login");
  }

  const response = await fetch(
    `${process.env.BACKEND_URL ?? "http://localhost:4000"}/me`,
    {
      headers: { Cookie: `auth_token=${token}` },
      cache: "no-store",
    },
  );
  if (response.status === 401) {
    redirect("/login");
  }
  if (!response.ok) {
    throw new Error("Unable to verify the authenticated account.");
  }

  return <ChatExperience />;
}
