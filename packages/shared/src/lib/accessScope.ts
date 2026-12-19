/**
 * アクセス範囲の許可リスト検証（FR-109）。
 * 対応：要件定義書 8.2節・FR-109、基本設計書 9.1節
 *
 * 背景：ChannelMessage.Read.All等のアプリケーション権限は、付与すると
 * テナント内の全チーム・全チャネルにアクセス可能になる。これをチーム単位に
 * 技術的に制限するEntra ID／Microsoft Graph側の標準機能は存在しない
 * （Application Access PolicyはCloud Communications API＝オンライン会議・
 * 仮想イベント関連の権限にのみ適用され、ChannelMessage.Read.All等には
 * 適用されないことをMicrosoft公式ドキュメントで確認済み）。
 *
 * したがって、対象チーム以外へのアクセス制限は、このモジュールのような
 * アプリケーション側の検証だけが実効的な制御になる。Graph APIを呼び出す
 * すべての経路が、必ずこの関数を経由するようにすること。
 *
 * 【モノレポ化に伴う変更】許可リストを引数（またはファクトリ関数）として
 * 受け取る形に変更した。PoCでは.envの単一チーム/チャネルペアがそのまま
 * 許可リストになるが、本開発（Azure Functions／Web UI）ではDBの
 * M_TARGET_CHANNELテーブルが許可リストの実体になる（基本設計書6.2節）。
 * sharedパッケージはその違いを知る必要がないよう、単純な配列を受け取るだけの
 * インターフェースにしている。
 */

export class ChannelNotAllowedError extends Error {
  constructor(teamId: string, channelId: string) {
    super(
      `teamId=${teamId}, channelId=${channelId} は許可リストに含まれていません。` +
        "設定ミスか、意図しない範囲へのアクセスの可能性があります。",
    );
    this.name = "ChannelNotAllowedError";
  }
}

export interface AllowedChannel {
  teamId: string;
  channelId: string;
}

export interface AccessScopeChecker {
  assertChannelAllowed(teamId: string, channelId: string): void;
  assertTeamAllowed(teamId: string): void;
}

/**
 * 許可リストから検証器を作る。
 *
 * 呼び出し側（poc／functions／web）が、自分の設定源（env、DB等）から
 * 許可リストを組み立てて渡す。sharedパッケージ自体は設定の取得方法を知らない。
 */
export function createAccessScopeChecker(allowlist: readonly AllowedChannel[]): AccessScopeChecker {
  return {
    assertChannelAllowed(teamId: string, channelId: string): void {
      const allowed = allowlist.some(
        (entry) => entry.teamId === teamId && entry.channelId === channelId,
      );
      if (!allowed) {
        throw new ChannelNotAllowedError(teamId, channelId);
      }
    },
    assertTeamAllowed(teamId: string): void {
      const allowed = allowlist.some((entry) => entry.teamId === teamId);
      if (!allowed) {
        throw new ChannelNotAllowedError(teamId, "(channel unspecified)");
      }
    },
  };
}
