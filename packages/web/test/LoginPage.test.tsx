/**
 * ログイン画面のテスト。
 *
 * 確認範囲：
 * - Microsoftログインボタンが表示される
 * - クリック時にauthClient.signIn.socialがprovider: "microsoft"で呼ばれる
 * - OAuth開始失敗時にエラーメッセージが表示される
 *
 * 実際のMicrosoft Entra IDとの通信・Azure実機でのOAuth成功可否は、このテストの
 * 対象外。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const mockSignInSocial = vi.fn();

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: {
      social: (...args: unknown[]) => mockSignInSocial(...args),
    },
  },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
}));

describe("LoginPage", () => {
  beforeEach(() => {
    mockSignInSocial.mockReset();
  });

  it("Microsoftでログインボタンが表示される", async () => {
    const { default: LoginPage } = await import("../app/login/page");
    render(<LoginPage />);

    expect(screen.getByRole("button", { name: "Microsoftでログイン" })).toBeInTheDocument();
  });

  it("ボタンクリック時にauthClient.signIn.socialがprovider: microsoftで呼ばれる", async () => {
    mockSignInSocial.mockResolvedValue({ error: null });
    const { default: LoginPage } = await import("../app/login/page");
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Microsoftでログイン" }));

    await waitFor(() => {
      expect(mockSignInSocial).toHaveBeenCalledWith(
        expect.objectContaining({ provider: "microsoft" }),
      );
    });
  });

  it("OAuth開始失敗時にエラーメッセージが表示される", async () => {
    mockSignInSocial.mockResolvedValue({ error: { message: "failed" } });
    const { default: LoginPage } = await import("../app/login/page");
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Microsoftでログイン" }));

    await waitFor(() => {
      expect(
        screen.getByText("ログインの開始に失敗しました。時間をおいて再度お試しください。"),
      ).toBeInTheDocument();
    });
  });
});
