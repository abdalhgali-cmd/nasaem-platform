---
name: nasaem-content-brand
description: >
  Brand, audience and compliance context for media and marketing content for نسائم الحرمين للسفر والسياحة
  (Nasaem Al-Haramain Travel & Tourism). Load this FIRST whenever writing or planning any marketing or
  social content for the agency: reels, captions, carousels, ads, campaign briefs, content calendars,
  WhatsApp/DM scripts, bios, hooks. Use it together with the Ootto content skills (content-factory,
  viral-hook-writer, reel-scripter, caption-and-hashtags, carousel-builder, content-calendar,
  campaign-brief, paid-social-brief, cta-writer, dm-script-writer, humanizer and others). Triggers:
  "محتوى", "منشور", "ريل", "إعلان", "حملة", "كابشن", "تسويق نسائم", "content for Nasaem", "post", "reel", "ad".
  Not for application code, the admin panel, pricing changes or customer records.
user-invokable: true
argument-hint: "[الخدمة + المنصة + الهدف]  e.g. عمرة رمضان · انستغرام ريل · رسائل واتساب"
---

# نسائم الحرمين — دليل صناعة المحتوى

Apply this context on top of whichever Ootto content skill does the actual job. Where an Ootto skill
conflicts with a rule here, this file wins.

## Who we are (public facts only, from `web/src/lib/site-config.ts`)
- الاسم: **نسائم الحرمين للسفر والسياحة** — Nasaem Al-Haramain Travel & Tourism (short: نسائم الحرمين).
- الفرع: كسلا، السودان. Website: nasaem-alharamain.com. Contact through the official WhatsApp/phone on the website.
  Re-read `site-config.ts` for current details instead of copying them from memory.
- Core services on the website: العمرة، الموافقة الأمنية لمصر، الزيارة العائلية للسعودية، طيران، فنادق، العبارات،
  وتتبع الطلب عبر الموقع دون إنشاء حساب. Check `web/src/lib/services.ts` / `active-services.ts` for what is
  currently active before promoting a service.

## Audience
Sudanese families and individuals (Kassala and eastern Sudan, plus Sudanese in Egypt, Saudi Arabia and the
Gulf) planning Umrah, travel to Egypt or family visits to Saudi Arabia. They decide with family, compare by
trust and clarity of requirements more than slogans, and mostly use WhatsApp and Facebook, then TikTok/Instagram.

## Voice
- Arabic first: clear Modern Standard Arabic, warm and respectful. Use light Sudanese colloquial only for
  short social hooks and replies, and never in religious or official-procedure content.
- Reverent with Umrah and the Two Holy Mosques: no gimmicks, clickbait, jokes, music-heavy trends or
  fake-urgency countdowns around worship. Avoid sensational "viral" hooks from going-viral / viral-hook-writer
  when the topic is religious. Use calm, helpful hooks (a question the pilgrim really asks, a required document,
  a common mistake).
- Practical and reassuring: documents needed, steps, timelines and what the agency does vs what the authority decides.

## Hard rules (compliance and truthfulness)
1. **No invented prices, dates, seats, discounts or success rates.** Use a price or package only if the
   user provides it or it is confirmed in the live public website. Otherwise use `[السعر يؤكده الفريق]`.
2. **Never present flights or hotels as real-time bookable inventory** and never promise availability. Use "نساعدك
   في الحجز / نرسل لك الخيارات المتاحة" wording.
3. **No guaranteed approvals.** Visas, the Egypt security approval and Saudi visits are decided by the
   authorities. Never write "مضمون" or "100%". Say "نتابع طلبك ونجهّز ملفك".
4. **No real customer data.** Do not use real names, photos, passports, phone numbers, case numbers or
   testimonials from the database, admin panel or staging/production. Testimonials only if the user supplies
   them with the customer's consent; otherwise use clearly marked placeholders `[شهادة عميل بموافقته]`.
5. **No fabricated metrics or social proof** (followers, "آلاف المعتمرين", ratings) unless the user supplies a verified number.
6. **CTAs must be deliverable:** WhatsApp to the official number, the website form, or `/track`. Don't run a
   "comment WORD and we'll DM you" loop unless a person or tool really replies (see comment-responder).
7. Respect platform ad policies for travel and religious content, and disclose paid partnerships (influencer-partnerships).
8. Drafts only: do not publish, schedule, boost or message anyone without the owner's approval.

## Default workflow
1. Ask, or infer from the request: الخدمة، المنصة، الهدف (وعي / استفسار واتساب / طلب عبر الموقع)، الموسم
   (رمضان، الإجازات، المولد...). Ask the user for any missing facts or prices. Do not guess them.
2. Run the matching Ootto skill:
   - Full reel pipeline → `content-factory` or `reel-scripter` → `on-screen-text-writer` → `caption-and-hashtags`
   - Hooks → `viral-hook-writer` / `ab-hook-tester` · Carousels → `carousel-builder` / `viral-carousel`
   - Plans → `content-pillar-builder`, `content-calendar`, `campaign-brief`, `paid-social-brief`, `utm-campaign-plan`
   - Replies and WhatsApp → `comment-responder`, `dm-script-writer`, `cta-writer`
   - Analysis → `analytics-readout`, `content-audit`, `competitor-teardown`, using only data the user pastes in
3. Pass the output through `humanizer` (Arabic: keep it natural, drop empty superlatives).
4. Finish with a compliance check against the hard rules above. List every placeholder the owner must fill.

## Suggested pillars
العمرة خطوة بخطوة · متطلبات ومستندات (مصر / السعودية) · قصص وتجارب (بموافقة) · خلف الكواليس في فرع كسلا ·
أسئلة شائعة وتتبع الطلب · مواسم وعروض (بأسعار مؤكدة فقط).

## Provenance
The generic skills come from github.com/Ootto-AI/claude-content-skills (MIT, commit 691875a, copied unmodified;
licence in `references/OOTTO-LICENSE`). Not installed: `agent-reach` (forced itself onto every search, URL and
GitHub task, pulled remote install instructions and needed cookies/scraping) and `ai-brain` (clashes with
Claude Code memory and needs an Obsidian MCP). Some skills mention them, so skip those steps. For research,
ask the user for links or data, or use normal web search.
