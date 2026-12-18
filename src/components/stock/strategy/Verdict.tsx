/** 規則有沒有通過「前半段挑、後半段驗證」 */
export default function Verdict({ r }: { r: { validated: boolean; thinTrain: boolean } }) {
  return r.validated ? (
    <span className="cs-ok">✓ 通過</span>
  ) : r.thinTrain ? (
    <span className="cs-thin" title="前半段幾乎沒出現過（不到 3 次），沒辦法用前半段挑、後半段驗證；但整段期間明顯比一般日子好（或差）">
      △ 樣本不足
    </span>
  ) : (
    <span className="cs-ng">✗ 未通過</span>
  );
}
