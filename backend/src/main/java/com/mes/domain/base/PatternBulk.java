package com.mes.domain.base;

import java.util.List;

/**
 * 패턴관리 엑셀 업로드 한 번 — 거래처 → 제품 → 패턴 순서로 한 트랜잭션에서 저장한다.
 * 새 거래처 · 새 제품은 아직 ID가 없으므로 제품은 거래처명, 패턴은 거래처명 + 품번으로 찾아 잇는다.
 */
public class PatternBulk {

    private List<Vendor> vendors;
    private List<Product> products;
    private List<Pattern> patterns;

    public List<Vendor> getVendors() {
        return vendors;
    }

    public void setVendors(List<Vendor> vendors) {
        this.vendors = vendors;
    }

    public List<Product> getProducts() {
        return products;
    }

    public void setProducts(List<Product> products) {
        this.products = products;
    }

    public List<Pattern> getPatterns() {
        return patterns;
    }

    public void setPatterns(List<Pattern> patterns) {
        this.patterns = patterns;
    }
}
