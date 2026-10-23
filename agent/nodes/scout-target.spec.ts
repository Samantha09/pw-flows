/**
 * scout-runner 节点「指定单页侦察」的候选选取测试（pickScoutTargets 纯函数）。
 */
import { test, expect } from '../../fixtures';
import type { AgentState, PageInfo } from '../state';
import { pickScoutTargets } from './scout-runner.node';

const PAGE = (url: string, hasPageEntity = false): PageInfo => ({ title: url, url, hasPageEntity });

function makeState(sitemap: PageInfo[]): AgentState {
    return { goal: 'g', sitemap } as never;
}

test('pickScoutTargets：target 给定时只侦察该页（已挖或无匹配则空）', () => {
    const state = makeState([PAGE('http://x/a'), PAGE('http://x/b', true)]);
    expect(pickScoutTargets(state, { url: 'http://x/a' }).map((p) => p.url)).toEqual(['http://x/a']);
    expect(pickScoutTargets(state, { url: 'http://x/b' })).toEqual([]);
    expect(pickScoutTargets(state, { url: 'http://x/none' })).toEqual([]);
});

test('pickScoutTargets：未给定时保持现行为（未挖页按相关度取前 10）', () => {
    const many = Array.from({ length: 12 }, (_, i) => PAGE(`http://x/${i}`));
    expect(pickScoutTargets(makeState(many))).toHaveLength(10);
    expect(pickScoutTargets(makeState([PAGE('http://x/a', true)]))).toEqual([]);
});
