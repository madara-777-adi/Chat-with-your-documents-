import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DashboardContent } from "./DashboardContent";

type CurrentUserResponse = {
  user: {
    email: string;
  };
};

export default async function DashboardPage() {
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
    throw new Error("Unable to load the authenticated account.");
  }

  const result = (await response.json()) as CurrentUserResponse;
  return <DashboardContent email={result.user.email} />;
}
