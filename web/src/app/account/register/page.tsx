import type { Metadata } from "next";
import { AuthPage } from "@/components/sections/auth-page";

export const metadata: Metadata = {
  title: "إنشاء حساب",
  description: "أنشئ حسابك في نسائم الحرمين لمتابعة طلباتك ومستنداتك والاستفادة من الكوبونات.",
};

export default function AccountRegisterPage() {
  return <AuthPage mode="register" />;
}
