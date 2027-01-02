import { MessageCircle } from "lucide-react";
import { siteConfig } from "@/lib/site-config";

export function WhatsAppButton({ whatsapp = siteConfig.whatsapp, hideOnPhones = false }: { whatsapp?: string; hideOnPhones?: boolean }) {
  const message = encodeURIComponent("السلام عليكم، أرغب في الاستفسار عن خدمات نسائم الحرمين للسفر والسياحة.");
  return (
    <a
      href={`https://wa.me/${whatsapp}?text=${message}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="تواصل معنا عبر واتساب"
      className={`fixed bottom-3 end-3 z-40 sm:bottom-6 sm:end-6 ${hideOnPhones ? "max-sm:hidden" : ""} flex size-12 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg shadow-black/20 transition hover:scale-105 sm:size-14`}
    >
      <MessageCircle className="size-7" fill="currentColor" strokeWidth={0} aria-hidden="true" />
    </a>
  );
}
