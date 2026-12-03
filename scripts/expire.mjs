/**
 * Existing projects are never re-graded by sanityCheckGrade (it only runs on newly added items),
 * so a project whose deadline has since passed would keep its A/B/C grade forever. Re-check them
 * every run: past deadline -> grade D. The status text is only rewritten when it is still an
 * automatic one ("newly discovered" / "open"); statuses the user set (following up, bid submitted...) stay.
 */
export function expireStaleProjects(projects, todayYmd) {
  let n = 0;
  for (const p of projects) {
    const m = String(p.deadlineBeijing || "").match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m || p.grade === "D") continue;
    if (`${m[1]}-${m[2]}-${m[3]}` >= todayYmd) continue; // deadline day itself still counts as open
    p.grade = "D";
    p.gradeLabel = { zh: "D-已错过/归档", en: "D — Missed / archived" };
    const st = p.status && typeof p.status === "object" ? `${p.status.zh || ""} ${p.status.en || ""}` : String(p.status || "");
    if (!st.trim() || /新发现|开放中|待定|Newly discovered|Open|TBD/i.test(st)) p.status = { zh: "已过期", en: "Expired" };
    n++;
  }
  return n;
}
