'use client';

import { defineFixtures, single, variants } from './_helpers';

export default defineFixtures({
  identifier: 'lobe-web-browsing',
  fixtures: {
    crawlMultiPages: single({
      args: {
        urls: ['https://example.org', 'https://docs.example.org'],
      },
      pluginState: {
        results: [
          {
            crawler: 'firecrawl',
            data: {
              content: 'LobeHub ships desktop and web experiences for AI collaboration.',
              description: 'Product homepage',
              title: 'LobeHub',
              url: 'https://example.org',
            },
            originalUrl: 'https://example.org',
          },
          {
            crawler: 'firecrawl',
            data: {
              content: 'Developer documentation for routing, tooling, and local testing.',
              description: 'Docs homepage',
              title: 'LobeHub Docs',
              url: 'https://docs.example.org',
            },
            originalUrl: 'https://docs.example.org',
          },
        ],
      },
    }),
    crawlSinglePage: single({
      args: { url: 'https://example.org/blog' },
      pluginState: {
        results: [
          {
            crawler: 'firecrawl',
            data: {
              content: 'Recent product updates and engineering notes.',
              description: 'Blog landing page',
              title: 'LobeHub Blog',
              url: 'https://example.org/blog',
            },
            originalUrl: 'https://example.org/blog',
          },
        ],
      },
    }),
    search: variants([
      {
        args: {
          query: 'LobeHub devtools preview route',
          searchEngines: ['google', 'bing'],
        },
        label: 'With results',
        pluginState: {
          query: 'LobeHub devtools preview route',
          results: [
            {
              content: 'Documentation and implementation notes about local preview tooling.',
              engines: ['google'],
              title: 'Preview tooling guide',
              url: 'https://docs.example.com/preview-tooling',
            },
            {
              content: 'Issue thread describing the /devtools route rollout.',
              engines: ['bing'],
              title: 'Builtin render devtools issue',
              url: 'https://linear.example.com/issue/',
            },
          ],
        },
      },
      {
        args: {
          query: 'undocumented internal preview snapshot harness',
          searchEngines: ['google'],
        },
        label: 'No results',
        pluginState: {
          query: 'undocumented internal preview snapshot harness',
          results: [],
        },
      },
    ]),
  },
});
