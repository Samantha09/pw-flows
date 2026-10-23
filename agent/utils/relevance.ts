/** 页面与用户目标的相关性得分；0 表示不相关。整词命中给满分，关键词分别累加。 */
export function relevanceScore(goal: string, page: { title: string; url: string }): number {
    const g = goal.toLowerCase();
    const title = page.title.toLowerCase();
    const url = page.url.toLowerCase();
    if (title.includes(g) || url.includes(g)) return 100;
    const keywords = g.split(/\s+/).filter((s) => s.length >= 2);
    let score = 0;
    for (const kw of keywords) {
        if (title.includes(kw)) score += 10;
        if (url.includes(kw)) score += 5;
    }
    return score;
}
