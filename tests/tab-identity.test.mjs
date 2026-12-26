import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTab, contentKey, readingUrl, reviewUrls } from '../extension/tab-identity.js';
import { findSimilarTitles } from '../extension/title-similarity.js';

function review(...urls) {
  const map = new Map();
  urls.forEach((url,id) => {
    if (!map.has(url)) map.set(url,[]);
    map.get(url).push({id,url,title:'同名网页'});
  });
  return reviewUrls(map);
}

test('topic numbers stay scoped to Linux.do, each floor and each URL survives', () => {
  const root = 'https://linux.do/t/';
  const result = review(root+'topic/45',root+'topic/45',root+'45/8',root+'a-topic/45/33',
    root+'topic/46',root+'topic/45?filter=summary',root+'topic/45#different',
    'https://other.linux.do/t/topic/45','https://linux.do.example.org/t/topic/45');
  assert.equal(result.unique,8);
  assert.equal(result.related.length,1);
  assert.deepEqual(result.related[0].entries.map(e=>e.info.floor),[undefined,'8','33']);
  assert.equal(result.similar.length,0);
  assert.equal(result.breakdown[0].total,7);
  assert.equal(classifyTab(root+'topic/45/8/other').kind,'page');
});

test('product hints isolate site, tenant, SKU, query values, hash routes and unknown formats', () => {
  for (const host of ['wzyp.cn','www.16688.com.cn']) {
    const base = 'https://'+host;
    const product = base+'/shop/A/product/41?sku=green';
    const result = review(product,product+'&utm_source=feed',base+'/shop/B/product/41?sku=green',
      base+'/shop/A/product/41?sku=red',base+'/product/41',base+'/product/42',
      base+'/#/goods/detail?id=41',base+'/#/goods/detail?id=42');
    assert.equal(result.related.length,1);
    assert.equal(result.related[0].entries.length,2);
    assert.equal(result.similar.length,0);
    assert.equal(classifyTab(base+'/#/goods/detail?id=41').id,'41');
    assert.equal(classifyTab(base+'/product/detail?id=41').id,'41');
    assert.equal(classifyTab(base+'/?goods_id=Qw12').id,'Qw12');
    assert.equal(classifyTab(base+'/product/41?productId=42').kind,'shop');
    assert.equal(classifyTab(base+'/short/abc').kind,'shop');
    assert.equal(classifyTab(base+'/goods/list').kind,'shop');
    assert.equal(classifyTab(base+'/item?id=1&id=2').kind,'shop');
  }
  assert.equal(review('https://wzyp.cn/item/1','https://www.16688.com.cn/item/1').related.length,0);
});

test('only known campaign fields are ignored in hints, other parameters and fragments survive', () => {
  const base = 'https://docs.example/p';
  const result = review(base,base+'?utm_campaign=a',base+'?page=2',base+'#x',base+'?ref=a',
    base+'?q=one',base+'?q=two',base+'?utm_unrecognized=z');
  assert.equal(result.unique,8);
  assert.equal(result.related.length,1);
  assert.equal(result.related[0].entries.length,2);
  assert.equal(result.similar.length,1);
  assert.equal(result.similar[0].entries.length,6);
  assert.equal(review(base+'?a=1&a=2',base+'?a=2&a=1').related.length,0);
});

test('order, merchant and redirect URLs stay protected even when repeated', () => {
  for (const path of ['/order','/merchant/register','/#/checkout','/?order_id=9','/#/detail?orderNo=33',
    '/jump/1','/go','/?target=https%3A%2F%2Fexample.org','/pay/abc']) {
    const url = 'https://www.16688.com.cn'+path;
    assert.ok(classifyTab(url).protect,path);
    assert.equal(review(url,url+'#other').similar.length,0);
  }
});

test('large inventories preserve all occurrences and never compare unrelated sites by title', () => {
  const result = review(...Array.from({length:10000},(_,i)=>'https://s'+(i%50)+'.example/'+(i%1600)));
  assert.equal(result.unique,1600);
  assert.equal(result.breakdown.length,50);
  assert.equal(result.breakdown.reduce((s,g)=>s+g.total,0),10000);
  assert.equal(result.similar.length,50);
  assert.equal(review().unique,0);
});

test('exact copies, confirmed content and unconfirmed links reduce the count only at their own level', () => {
  const topic = 'https://linux.do/t/topic/12345';
  const shop = 'https://wzyp.cn/product/123';
  const result = review(topic, topic, topic+'/8', topic+'/36', 'https://linux.do/t/topic/67890',
    shop, shop+'?utm_source=feed', shop+'?sku=456', 'https://wzyp.cn/product/456',
    'https://wzyp.cn/order/123', 'https://wzyp.cn/order/123',
    'https://docs.example/article', 'https://docs.example/article?utm_campaign=news',
    'https://docs.example/p/1', 'https://docs.example/p/2');
  assert.equal(result.unique, 13);
  assert.equal(result.distinct, 10);
  assert.equal(result.content.length, 2);
  assert.equal(result.suspected.length, 2);
  const linux = result.breakdown.find(site => site.site === 'linux.do');
  assert.deepEqual([linux.total, linux.extra, linux.distinct, linux.independent.length], [5, 1, 2, 1]);
  const store = result.breakdown.find(site => site.site === 'wzyp.cn');
  assert.deepEqual([store.total, store.extra, store.distinct, store.content.length, store.suspected.length],
    [6, 1, 5, 0, 1]);
  assert.equal(store.suspected[0].entries[0].info.id, '123');
  assert.equal(contentKey(shop), null);
  assert.equal(contentKey('https://wzyp.cn/unknown'), null);
  assert.equal(contentKey('https://wzyp.cn/order/123'), null);
  assert.equal(review().distinct, 0);
});

test('content keys preserve origin, unknown campaigns, versions, field encoding, order and hash state', () => {
  const root = 'https://linux.do/t/topic/123';
  for (const alias of ['https://linux.do/t/123', 'https://linux.do/t/123/8',
    'https://linux.do/t/2026-news/123/36/', root+'?utm_source=x&utm_medium=ref&utm_campaign=test']) {
    assert.equal(contentKey(root), contentKey(alias), alias);
  }
  for (const other of ['https://linux.do/t/123/8/37', 'https://linux.do/t/topic/124',
    'https://evil.linux.do/t/topic/123', 'http://linux.do/t/topic/123', 'https://linux.do:444/t/topic/123',
    ...['#', '?', '#answer', '?view=full', '?page=2', '?version=2', '?q=abc', '?sku=1',
      '?utm_unknown=keep', '?utm_term=test', '?utm_content=v2', '?sort=latest'].map(tail => root + tail)]) {
    assert.notEqual(contentKey(root), contentKey(other), other);
  }
  const p = 'https://example.org/path?';
  assert.equal(contentKey(p+'q=x%20y&v=2'), contentKey(p+'utm_source=x&q=x%20y&utm_medium=m&v=2'));
  for (const other of ['q=x+y&v=2', 'v=2&q=x%20y', 'q=x%20y&v=2&v=2', 'q=x%20y&v=2#1']) {
    assert.notEqual(contentKey(p+'q=x%20y&v=2'), contentKey(p+other), other);
  }
});

test('shop resources and hash routes expose their variant but never grant cross-URL close authority', () => {
  for (const host of ['wzyp.cn', 'www.wzyp.cn', '16688.com.cn', 'www.16688.com.cn']) {
    const base = 'https://' + host;
    const url = base + '/#/resource/detail?id=ABC&version=4';
    assert.equal(classifyTab(url).kind, 'resource');
    assert.equal(classifyTab(url).id, 'ABC');
    assert.deepEqual(classifyTab(url).variants, ['version=4']);
    assert.equal(classifyTab(base + '/resource/234').kind, 'resource');
    assert.equal(classifyTab(base + '/item/1?id=2').kind, 'shop');
    assert.equal(classifyTab(base + '/?resource_id=R12').id, 'R12');
    const result = review(url, url+'&utm_medium=ad', url.replace('=4','=5'), base+'/unknown', base+'/other');
    assert.equal(result.content.length, 0);
    assert.equal(result.distinct, 5);
    assert.equal(result.suspected.length, 2);
    assert.equal(result.breakdown[0].pending.length, 2);
    assert.equal(contentKey(url), null);
  }
  for (const route of ['/#/order/1', '/%6frder/43', '/订单/1', '/?action=checkout', '/#order_no=44',
    '/?route=order%2Fdetail', '/#!/payment', '/?tradeNumber=1', '/#/redirect/abc',
    '/#/myOrder', '/?m=orderDetail', '/user/orderList.php', '/purchase/9']) {
    assert.ok(classifyTab('https://wzyp.cn'+route).protect, route);
  }
});

test('shop ID aliases can be compared manually only within a matching route, tenant and edition', () => {
  const shop = 'https://wzyp.cn/shop/A';
  const urls = [
    shop + '/product/42?sku=blue',
    shop + '/product/detail?id=42&sku=blue',
    shop + '/product?sku=blue&product_id=42',
    shop + '/product?sku=red&id=42',
    shop + '/product/42?sku=blue&edition=2',
    shop + '/product/43?sku=blue',
    shop + '/item/42?sku=blue',
    shop + '/resource/42?sku=blue',
    'https://wzyp.cn/shop/B/product/42?sku=blue',
    'https://wzyp.cn/#/shop/A/product/42?sku=blue'
  ];
  const result = review(...urls);
  assert.equal(result.suspected.length, 1);
  assert.equal(result.suspected[0].entries.length, 3);
  assert.equal(result.distinct, urls.length);
  assert.equal(result.content.length, 0);
  assert.equal(classifyTab(shop + '/product/detail?resource_id=42').kind, 'shop');
});

test('a local reading link may update only the floor of the same Linux.do topic', () => {
  const reading = { topic: '19', floor: '8' };
  for (const base of ['https://linux.do/t/topic/19', 'https://linux.do/t/19', 'https://linux.do/t/2026-notes/19']) {
    for (const suffix of ['', '/', '/4', '/4/']) {
      const url = base + suffix + '?filter=all#last';
      assert.equal(readingUrl({ url, reading }), base + '/8?filter=all#last');
      assert.equal(readingUrl({ url, reading: { ...reading, topic: '45' } }), url);
      assert.equal(readingUrl({ url, reading: { ...reading, floor: '../pay' } }), url);
    }
  }
  assert.equal(readingUrl({ url: 'https://example.com/t/topic/19', reading }), null);
});

test('optional cross-site title comparison has no effect on groups or independent content totals', () => {
  const rows = [
    ['https://a.example/1', '浏览器如何保留长文阅读进度与标签页分组 - 甲站'],
    ['https://b.example/2', '浏览器如何保留长文阅读进度与标签页分组 | 乙站'],
    ['https://a.example/3', '常见浏览器的标签页分组和阅读进度保存指南 - 甲站'],
    ['https://c.example/4', '浏览器的标签页分组和阅读进度保存指南 | 丙站'],
    ['https://a.example/5', 'Open source software tools for browser tabs 2025'],
    ['https://b.example/6', 'Open source software tools for browser tabs 2026'],
    ['https://a.example/order/1', '浏览器如何保留长文阅读进度与标签页分组'],
    ['https://wzyp.cn/product/10', '浏览器如何保留长文阅读进度与标签页分组'],
    ['https://c.example/7', 'Home'],
    ['https://a.example/7', 'Home'],
    ['https://a.example/8', 'Useful notes for all readers of the same blog'],
    ['https://www.a.example/8', 'Useful notes for all readers of the same blog']
  ];
  const result = reviewUrls(new Map(rows.map(([url, title], id) => [url, [{ id, title, url }]])));
  const before = structuredClone(result);
  const suggestions = findSimilarTitles(result);
  assert.deepEqual(suggestions.map(group => group.entries.map(e => e.copies[0].id)), [[0, 1], [2, 3]]);
  assert.deepEqual(result, before);
  assert.equal(result.distinct, rows.length);
  assert.equal(result.content.length, 0);
  assert.deepEqual(findSimilarTitles(review()), []);
});
