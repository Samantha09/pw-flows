import { test, expect } from '../../fixtures';
import { relevanceScore } from './relevance';

test('目标整词命中标题或 URL 时得满分', () => {
    expect(relevanceScore('login', { title: 'Login', url: '/x' })).toBe(100);
    expect(relevanceScore('login', { title: 'x', url: '/login' })).toBe(100);
});

test('关键词分别命中标题与 URL 时累加', () => {
    // 'add' 命中标题(+10)，'app' 命中标题(+10)；标题刻意不用 'Add application'，否则整词 'add app' 命中会直接给满分
    expect(relevanceScore('add app', { title: 'Add an application', url: '/other' })).toBe(20);
    // 'risk' 命中标题(+10)，'list' 命中 URL(+5)
    expect(relevanceScore('risk list', { title: 'risk warning', url: '/list' })).toBe(15);
});

test('单字符词与完全无关页面得 0', () => {
    expect(relevanceScore('a b', { title: 'nothing', url: '/none' })).toBe(0);
    expect(relevanceScore('add app', { title: 'about', url: '/about' })).toBe(0);
});
