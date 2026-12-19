package server

import (
	"path/filepath"
	"testing"

	"newsnext/server/internal/script"
)

func TestSourceParsersWithoutLoader(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	code := `const {parseRss,htmlToMarkdown}=await import('@newsnext/sdk/source');
      const xml='<rss><channel><title>Feed</title><item><title>Story</title><link>/story</link><description>&lt;p&gt;Body&lt;/p&gt;</description></item></channel></rss>';
      const parsed=parseRss(xml);
      if(parsed.items[0].url!=='/story'||parsed.items[0].content.html!=='<p>Body</p>')throw Error('Parser rewrote source data');
      if(parseRss(new TextEncoder().encode(xml)).items[0].title!=='Story')throw Error('RSS bytes failed');
      const invalidDate=parseRss(xml.replace('</item>', '<pubDate>2025-02-29</pubDate></item>'));
      if(invalidDate.items[0].title!=='Story'||'publishedAt' in invalidDate.items[0])throw Error('Invalid publication date was not omitted');
      const atom=parseRss('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom</title><link href="https://example.test/atom"/></entry></feed>');
      const json=parseRss(JSON.stringify({version:'https://jsonfeed.org/version/1.1',title:'Feed',items:[{id:'one',url:'https://example.test/json',title:'JSON'}]}));
      if(atom.items.length!==1||json.items.length!==1)throw Error('Feed format lost');
      for(const invalid of ['', '<rss><channel><item></channel></rss>', '{']){
        let failed=false;try{parseRss(invalid)}catch{failed=true}
        if(!failed)throw Error('Invalid feed accepted');
      }
      if(!htmlToMarkdown('<a href="/story">Read</a>', 'https://example.test/').includes('https://example.test/story'))throw Error('Markdown base lost');
      return true;`
	_, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), script.Host{RSS: parseRSS}, nil)
	if err != nil {
		t.Fatal(err)
	}
}
