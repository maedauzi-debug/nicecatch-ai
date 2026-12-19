/**
 * 管理者画面でのTeamsディープリンク表示のテスト（FR-405）。
 *
 * 【検証したいこと】リンクを出す条件が画面レベルで守られていること。
 * 情報が欠けた候補にリンクを出してしまうと、管理者が別のメッセージを「元メッセージ」として
 * 事実確認してしまう。これはFR-405の目的（事実確認できるようにする）を損なうため、
 * 「出さない」ことの検証を「出す」ことと同じ重さで行う。
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ManagerCandidateList } from "../app/manager/ManagerCandidateList";
import type { CandidateApiResponse } from "@nicecatch/shared";

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LINK_LABEL = "元メッセージをTeamsで開く";

function makeCandidate(overrides: Partial<CandidateApiResponse> = {}): CandidateApiResponse {
  return {
    id: 1,
    source: "teams",
    teamId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    channelId: "19:53c7e8263d804de0b35d7ee6d082fb00@thread.tacv2",
    messageId: "1648741500652",
    parentMessageId: "1648741500652",
    signalType: "reaction",
    actorAadObjectId: "u1",
    actorDisplayName: "山田 太郎",
    counterpartUserIds: ["u2"],
    messageDate: "2026-08-05T09:00:00Z",
    detectedAt: "2026-08-06T02:00:00Z",
    categories: ["問題解決"],
    actionDetail: "テスト行動",
    summary: "テスト要約",
    evidenceText: "テスト根拠",
    confidence: "high",
    knowledgeCandidate: false,
    privacyLevel: "manager_and_self",
    status: "visible_to_manager",
    selfReviewDeadline: "2026-08-08T09:00:00Z",
    selfUseFlag: false,
    ...overrides,
  };
}

describe("管理者画面のTeamsディープリンク（FR-405）", () => {
  it("必要な値が揃った候補にはリンクを表示する", () => {
    render(<ManagerCandidateList initialCandidates={[makeCandidate()]} tenantId={TENANT_ID} />);

    const link = screen.getByRole("link", { name: LINK_LABEL });
    expect(link).toHaveAttribute(
      "href",
      "https://teams.microsoft.com/l/message/" +
        "19%3A53c7e8263d804de0b35d7ee6d082fb00%40thread.tacv2/1648741500652" +
        `?tenantId=${TENANT_ID}` +
        "&groupId=cccccccc-cccc-4ccc-8ccc-cccccccccccc" +
        "&parentMessageId=1648741500652",
    );
  });

  it("外部リンクには target=_blank と rel=noopener noreferrer を付ける", () => {
    render(<ManagerCandidateList initialCandidates={[makeCandidate()]} tenantId={TENANT_ID} />);

    const link = screen.getByRole("link", { name: LINK_LABEL });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("parentMessageId が無い候補（以前の既存データ）にはリンクを表示しない", () => {
    render(
      <ManagerCandidateList
        initialCandidates={[makeCandidate({ parentMessageId: undefined })]}
        tenantId={TENANT_ID}
      />,
    );

    expect(screen.queryByRole("link", { name: LINK_LABEL })).not.toBeInTheDocument();
  });

  it("tenantId を解決できない場合はリンクを表示しない", () => {
    render(<ManagerCandidateList initialCandidates={[makeCandidate()]} tenantId={undefined} />);

    expect(screen.queryByRole("link", { name: LINK_LABEL })).not.toBeInTheDocument();
  });

  it("採用済み・非表示済みの候補でもリンクは表示する（事実確認はいつでも必要）", () => {
    render(
      <ManagerCandidateList
        initialCandidates={[makeCandidate({ id: 1, status: "adopted" })]}
        tenantId={TENANT_ID}
      />,
    );

    expect(screen.getByRole("link", { name: LINK_LABEL })).toBeInTheDocument();
  });

  it("リンクを出せる候補と出せない候補が混在しても、出せる分だけ表示する", () => {
    render(
      <ManagerCandidateList
        initialCandidates={[
          makeCandidate({ id: 1 }),
          makeCandidate({ id: 2, messageId: "msg-2", parentMessageId: undefined }),
        ]}
        tenantId={TENANT_ID}
      />,
    );

    expect(screen.getAllByRole("link", { name: LINK_LABEL })).toHaveLength(1);
  });
});
