import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The FAQ exists in three copies: the visible page, the JSON-LD FAQPage (search engines) and llms-full.txt
// (AI crawlers). Nothing generates one from another, so an edit to one copy must be made in all three.
const html = readFileSync('src/index.html', 'utf8')
const llms = readFileSync('src/public/llms-full.txt', 'utf8')

const pageFaq = html.slice(html.indexOf('<h2 id="faq">'))
const page = [...pageFaq.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/gs)].map((m) => [m[1], m[2]])
const jsonLd = [...html.matchAll(/"name": "(.*?)",\s*"acceptedAnswer": \{ "@type": "Answer", "text": "(.*?)" \}/g)].map((m) => [m[1], m[2]])
const llmsFaq = llms.slice(llms.indexOf('## Questions and answers'))
const text = [...llmsFaq.matchAll(/^### (.*)\n\n(.*)$/gm)].map((m) => [m[1], m[2]])

describe('FAQ copies', () => {
  it('has the same questions and answers in the page, the JSON-LD and llms-full.txt', () => {
    expect(page.length).toBeGreaterThan(5)
    expect(jsonLd).toEqual(page)
    expect(text).toEqual(page)
  })
})
