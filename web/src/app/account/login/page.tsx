import type { Metadata } from "next";
import { AuthPage } from "@/components/sections/auth-page";

export const metadata: Metadata = {
  title: "تسجيل الدخول",
  description: "سجّل الدخول إلى حسابك في نسائم الحرمين لمتابعة طلباتك ومستنداتك وكوبوناتك.",
};

export default function AccountLoginPage() {
  return <AuthPage mode="login" />;
}
