import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import ProfileError from "@/app/[locale]/u/[username]/error";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";

describe("个人页的服务端故障提示", () => {
  for (const [locale, messages] of [
    ["en", en],
    ["zh", zh],
  ] as const) {
    it(`${locale} 使用当前语言和本地化导航，只展示排查编号`, () => {
      const error = Object.assign(new Error("private-upstream-message"), {
        digest: "id-171",
      });
      const markup = renderToStaticMarkup(
        <NextIntlClientProvider
          locale={locale}
          messages={messages}
          timeZone="UTC"
        >
          <ProfileError error={error} retry={vi.fn()} />
        </NextIntlClientProvider>,
      );
      const t = messages.profile.requestFailure;
      expect(markup).toContain('role="alert"');
      expect(markup).toContain(t.title);
      expect(markup).toContain(t.retry);
      expect(markup).toContain(`href="/${locale}/rank"`);
      expect(markup).toContain("id-171");
      expect(markup).not.toContain(error.message);
    });
  }
});
