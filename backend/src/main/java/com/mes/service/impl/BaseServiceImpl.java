package com.mes.service.impl;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

import org.springframework.beans.factory.annotation.Value;
import jakarta.annotation.PostConstruct;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import com.mes.common.exception.BusinessException;
import com.mes.common.exception.ErrorCode;
import com.mes.common.response.PageResponse;
import com.mes.common.util.Paging;
import com.mes.dao.BaseDao;
import com.mes.domain.base.Auth;
import com.mes.domain.base.AuthGroup;
import com.mes.domain.base.Dept;
import com.mes.domain.base.AuthMenuItem;
import com.mes.domain.base.Downtime;
import com.mes.domain.base.DowntimeReason;
import com.mes.domain.base.DowntimeRequest;
import com.mes.domain.base.Equipment;
import com.mes.domain.base.EquipmentUnit;
import com.mes.domain.base.LoginHist;
import com.mes.domain.base.LoginRequest;
import com.mes.domain.base.Pattern;
import com.mes.domain.base.PatternBulk;
import com.mes.domain.base.PatternHist;
import com.mes.domain.base.Product;
import com.mes.domain.base.ProductImage;
import com.mes.domain.base.User;
import com.mes.domain.base.Vendor;
import com.mes.menu.domain.MenuGroup;
import com.mes.menu.domain.MenuItem;
import com.mes.menu.service.MenuService;
import com.mes.service.BaseService;

@Service
@Transactional(readOnly = true)
public class BaseServiceImpl implements BaseService {

    private static final Set<String> VENDOR_TYPES = Set.of("매출처", "매입처", "외주처", "겸용");
    private static final Set<String> EQUIP_STATUSES = Set.of("가동", "정지", "고장", "점검", "유지보수");
    private static final Set<String> DOWNTIME_TYPES = Set.of("계획정지", "고장정지", "대기", "기타");
    private static final String IPV4 = "^((25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1?\\d?\\d)$";
    private static final Set<String> PRICE_UNITS = Set.of("KG", "EA");
    private static final Set<String> HARDNESS_UNITS = Set.of("HRC", "HV", "HB", "HRB");
    private static final Set<String> IMAGE_EXTENSIONS = Set.of("jpg", "jpeg", "png", "webp", "gif");
    private static final int MAX_PRODUCT_IMAGES = 5;
    private static final long MAX_IMAGE_BYTES = 10L * 1024 * 1024;
    private static final Set<String> SPEED_UNITS = Set.of("Hz", "mm/min", "m/h");
    private static final BigDecimal MAX_FURNACE_TEMP = new BigDecimal("1500");
    private static final BigDecimal MAX_CP = new BigDecimal("3");

    @Value("${app.product-image-dir}")
    private String productImageRoot;

    private final BaseDao baseDao;
    private final MenuService menuService;
    private final PasswordEncoder passwordEncoder;

    public BaseServiceImpl(BaseDao baseDao, MenuService menuService, PasswordEncoder passwordEncoder) {
        this.baseDao = baseDao;
        this.menuService = menuService;
        this.passwordEncoder = passwordEncoder;
    }

    /** 패턴 호기 칸 — 예전 DB에 없으면 서버가 켜질 때 추가(빈 값 = 공통). 실패해도 서버는 뜬다 */
    @PostConstruct
    void ensurePatternEquipColumn() {
        try {
            baseDao.ensurePatternEquipColumn();
        } catch (RuntimeException e) {
            org.slf4j.LoggerFactory.getLogger(BaseServiceImpl.class).warn("패턴 호기 칸 추가 실패: {}", e.getMessage());
        }
    }

    @Override
    public PageResponse<User> getUserList(int page, int size, String keyword) {
        int pageNum = Paging.normalizePage(page);
        int pageSize = Paging.normalizeSize(size);
        List<User> content = baseDao.selectUserList(Paging.offset(pageNum, pageSize), pageSize, keyword);
        content.forEach(u -> u.setPassword(null));
        long totalElements = baseDao.selectUserCount(keyword);
        return PageResponse.of(content, pageNum, pageSize, totalElements);
    }

    @Override
    @Transactional
    public User createUser(User user) {
        if (user.getLoginId() == null || user.getLoginId().isBlank()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "아이디를 입력해주세요.");
        }
        if (user.getPassword() == null || user.getPassword().isBlank()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "비밀번호를 입력해주세요.");
        }
        if (user.getUserName() == null || user.getUserName().isBlank()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이름을 입력해주세요.");
        }
        if (baseDao.selectUserByLoginId(user.getLoginId()) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미 사용 중인 아이디입니다.");
        }
        user.setPassword(passwordEncoder.encode(user.getPassword()));
        if (user.getUseYn() == null || user.getUseYn().isBlank()) {
            user.setUseYn("Y");
        }
        normalizeUserGroup(user);
        baseDao.insertUser(user);
        User created = baseDao.selectUserById(user.getUserId());
        created.setPassword(null);
        return created;
    }

    @Override
    @Transactional
    public User updateUser(Long userId, User user) {
        User existing = baseDao.selectUserById(userId);
        if (existing == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 사용자입니다.");
        }
        if (user.getUserName() == null || user.getUserName().isBlank()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이름을 입력해주세요.");
        }
        user.setUserId(userId);
        if (user.getPassword() != null && !user.getPassword().isBlank()) {
            user.setPassword(passwordEncoder.encode(user.getPassword()));
        } else {
            user.setPassword(null);
        }
        normalizeUserGroup(user);
        baseDao.updateUser(user);
        User updated = baseDao.selectUserById(userId);
        updated.setPassword(null);
        return updated;
    }

    @Override
    @Transactional
    public void deleteUser(Long userId) {
        if (baseDao.selectUserById(userId) == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 사용자입니다.");
        }
        baseDao.deleteAuthByUserId(userId);
        baseDao.deleteUser(userId);
    }

    // ===================== 거래처관리 (base_vendor) =====================

    @Override
    public List<Vendor> getVendorList(String vendorType, String useYn, String keyword) {
        return baseDao.selectVendorList(vendorType, useYn, keyword);
    }

    @Override
    public Vendor getVendorById(Long vendorId) {
        Vendor vendor = baseDao.selectVendorById(vendorId);
        if (vendor == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 거래처입니다.");
        }
        return vendor;
    }

    @Override
    @Transactional
    public Vendor createVendor(Vendor vendor) {
        normalizeVendor(vendor);
        validateVendor(vendor, null);

        if (vendor.getVendorCode().isEmpty()) {
            vendor.setVendorCode(String.format("V%04d", baseDao.selectVendorMaxAutoCodeNo() + 1));
        } else if (baseDao.selectVendorByCode(vendor.getVendorCode()) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미 사용 중인 거래처코드입니다.");
        }
        if (vendor.getUseYn().isEmpty()) {
            vendor.setUseYn("Y");
        }
        baseDao.insertVendor(vendor);
        return baseDao.selectVendorById(vendor.getVendorId());
    }

    @Override
    @Transactional
    public Vendor updateVendor(Long vendorId, Vendor vendor) {
        getVendorById(vendorId);
        vendor.setVendorId(vendorId);
        normalizeVendor(vendor);
        validateVendor(vendor, vendorId);
        if (vendor.getUseYn().isEmpty()) {
            vendor.setUseYn("Y");
        }
        baseDao.updateVendor(vendor);
        return baseDao.selectVendorById(vendorId);
    }

    @Override
    @Transactional
    public void deleteVendors(List<Long> vendorIds) {
        if (vendorIds == null || vendorIds.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "삭제할 거래처를 선택해주세요.");
        }
        if (baseDao.countProductsByVendorIds(vendorIds) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "제품이 등록된 거래처는 삭제할 수 없습니다. 사용여부를 '미사용'으로 바꿔주세요.");
        }
        vendorIds.forEach(baseDao::deleteVendor);
    }

    /** 컬럼이 전부 NOT NULL DEFAULT '' 라서 null을 빈 문자열로 맞추고 앞뒤 공백을 지운다. */
    private void normalizeVendor(Vendor v) {
        v.setVendorCode(trim(v.getVendorCode()).toUpperCase());
        v.setVendorName(trim(v.getVendorName()));
        v.setVendorType(trim(v.getVendorType()));
        v.setCeoName(trim(v.getCeoName()));
        v.setBizNo(formatBizNo(trim(v.getBizNo())));
        v.setBizType(trim(v.getBizType()));
        v.setBizItem(trim(v.getBizItem()));
        v.setTel(trim(v.getTel()));
        v.setFax(trim(v.getFax()));
        v.setZipCode(trim(v.getZipCode()));
        v.setAddress(trim(v.getAddress()));
        v.setAddressDetail(trim(v.getAddressDetail()));
        v.setManagerName(trim(v.getManagerName()));
        v.setManagerPhone(trim(v.getManagerPhone()));
        v.setManagerEmail(trim(v.getManagerEmail()));
        v.setRemark(trim(v.getRemark()));
        v.setUseYn(trim(v.getUseYn()).toUpperCase());
        v.setRegUserName(trim(v.getRegUserName()));
    }

    private void validateVendor(Vendor v, Long excludeId) {
        if (v.getVendorName().isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "거래처명을 입력해주세요.");
        }
        if (v.getVendorType().isEmpty()) {
            v.setVendorType("매출처");
        } else if (!VENDOR_TYPES.contains(v.getVendorType())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "구분은 매출처/매입처/외주처/겸용 중 하나여야 합니다.");
        }
        if (!v.getBizNo().isEmpty()) {
            if (!v.getBizNo().matches("\\d{3}-\\d{2}-\\d{5}")) {
                throw new BusinessException(ErrorCode.INVALID_PARAMETER, "사업자번호는 숫자 10자리로 입력해주세요.");
            }
            Vendor dup = baseDao.selectVendorByBizNo(v.getBizNo(), excludeId);
            if (dup != null) {
                throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                        "이미 등록된 사업자번호입니다. (" + dup.getVendorCode() + " " + dup.getVendorName() + ")");
            }
        }
        if (!v.getUseYn().isEmpty() && !"Y".equals(v.getUseYn()) && !"N".equals(v.getUseYn())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "사용여부는 Y 또는 N이어야 합니다.");
        }
    }

    /** 숫자 10자리면 000-00-00000 으로 맞춘다. 그 외 형식은 그대로 두고 검증에서 걸러낸다. */
    private static String formatBizNo(String raw) {
        String digits = raw.replaceAll("\\D", "");
        if (digits.length() == 10) {
            return digits.substring(0, 3) + "-" + digits.substring(3, 5) + "-" + digits.substring(5);
        }
        return raw;
    }

    private static String trim(String s) {
        return s == null ? "" : s.trim();
    }

    // ===================== 제품관리 (base_product / base_product_image) =====================

    @Override
    public List<Product> getProductList(Long vendorId, String useYn, String keyword) {
        List<Product> products = baseDao.selectProductList(vendorId, useYn, keyword);
        attachImages(products);
        return products;
    }

    @Override
    public Product getProductById(Long productId) {
        Product product = baseDao.selectProductById(productId);
        if (product == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 제품입니다.");
        }
        attachImages(List.of(product));
        return product;
    }

    @Override
    @Transactional
    public Product createProduct(Product product) {
        normalizeProduct(product);
        validateProduct(product, null);

        if (product.getProductCode().isEmpty()) {
            product.setProductCode(String.format("P%04d", baseDao.selectProductMaxAutoCodeNo() + 1));
        } else if (baseDao.selectProductByCode(product.getProductCode()) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미 사용 중인 제품코드입니다.");
        }
        baseDao.insertProduct(product);
        return getProductById(product.getProductId());
    }

    @Override
    @Transactional
    public Product updateProduct(Long productId, Product product) {
        Product old = getProductById(productId);
        product.setProductId(productId);
        normalizeProduct(product);
        validateProduct(product, productId);
        // 경도 규격·CHECK SHEET·측정 기록이 품번으로 이어져 있어 품번은 바꾸지 않는다
        if (!old.getPartNo().equals(product.getPartNo()) && baseDao.countHardnessSpecsByProductIds(List.of(productId)) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "경도 규격이 등록된 제품은 품번을 바꿀 수 없습니다. 새 제품으로 등록해주세요.");
        }
        baseDao.updateProduct(product);
        return getProductById(productId);
    }

    @Override
    @Transactional
    public void deleteProducts(List<Long> productIds) {
        if (productIds == null || productIds.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "삭제할 제품을 선택해주세요.");
        }
        if (baseDao.countPatternsByProductIds(productIds) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "패턴이 등록된 제품은 삭제할 수 없습니다. 사용여부를 '미사용'으로 바꿔주세요.");
        }
        if (baseDao.countHardnessSpecsByProductIds(productIds) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "경도 규격이 등록된 제품은 삭제할 수 없습니다. 사용여부를 '미사용'으로 바꿔주세요.");
        }
        for (Long id : productIds) {
            baseDao.deleteProduct(id); // 이미지 행은 FK ON DELETE CASCADE로 같이 지워진다
            deleteDirectoryQuietly(productImageDir(id));
        }
    }

    @Override
    @Transactional
    public ProductImage uploadProductImage(Long productId, int slot, MultipartFile file, MultipartFile thumb) {
        getProductById(productId);
        if (slot < 1 || slot > MAX_PRODUCT_IMAGES) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미지 칸은 1~" + MAX_PRODUCT_IMAGES + "번입니다.");
        }
        if (file == null || file.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미지 파일이 없습니다.");
        }
        String original = file.getOriginalFilename() == null ? "image" : file.getOriginalFilename();
        String ext = original.contains(".") ? original.substring(original.lastIndexOf('.') + 1).toLowerCase() : "";
        if (!IMAGE_EXTENSIONS.contains(ext)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미지는 jpg, png, webp, gif 파일만 올릴 수 있습니다.");
        }
        if (file.getSize() > MAX_IMAGE_BYTES) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미지는 한 장에 10MB까지 올릴 수 있습니다.");
        }

        Path dir = productImageDir(productId);
        String base = UUID.randomUUID().toString().replace("-", "");
        String fileName = base + "." + ext;
        String thumbName = (thumb != null && !thumb.isEmpty()) ? base + "_t.jpg" : "";
        try {
            Files.createDirectories(dir);
            file.transferTo(dir.resolve(fileName));
            if (!thumbName.isEmpty()) {
                thumb.transferTo(dir.resolve(thumbName));
            }
        } catch (IOException e) {
            throw new BusinessException(ErrorCode.INTERNAL_SERVER_ERROR, "이미지 저장에 실패했습니다.");
        }

        // 같은 칸에 이미 있던 이미지는 교체 — 행을 지운 뒤 새로 넣고, 옛 파일은 마지막에 지운다
        ProductImage old = baseDao.selectProductImageBySlot(productId, slot);
        if (old != null) {
            baseDao.deleteProductImage(old.getImageId());
        }
        ProductImage image = new ProductImage();
        image.setProductId(productId);
        image.setSlot(slot);
        image.setOrigFileName(original);
        image.setFileName(fileName);
        image.setThumbFileName(thumbName);
        image.setFileSize(file.getSize());
        baseDao.insertProductImage(image);
        if (old != null) {
            deleteImageFilesQuietly(old);
        }
        return baseDao.selectProductImageById(image.getImageId());
    }

    @Override
    @Transactional
    public void deleteProductImage(Long productId, Long imageId) {
        ProductImage image = baseDao.selectProductImageById(imageId);
        if (image == null || !image.getProductId().equals(productId)) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 이미지입니다.");
        }
        baseDao.deleteProductImage(imageId);
        deleteImageFilesQuietly(image);
    }

    @Override
    @Transactional
    public void reorderProductImages(Long productId, List<ProductImage> slots) {
        if (slots == null || slots.isEmpty()) {
            return;
        }
        Set<Integer> used = new HashSet<>();
        for (ProductImage s : slots) {
            ProductImage image = baseDao.selectProductImageById(s.getImageId());
            if (image == null || !image.getProductId().equals(productId)) {
                throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 이미지입니다.");
            }
            if (s.getSlot() == null || s.getSlot() < 1 || s.getSlot() > MAX_PRODUCT_IMAGES || !used.add(s.getSlot())) {
                throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미지 칸 번호가 올바르지 않습니다.");
            }
        }
        // (product_id, slot) 유니크라 서로 칸을 맞바꾸면 중간에 충돌한다 — 먼저 음수 임시 칸으로 비켜놓고 다시 넣는다
        for (ProductImage s : slots) {
            baseDao.updateProductImageSlot(s.getImageId(), -s.getSlot());
        }
        for (ProductImage s : slots) {
            baseDao.updateProductImageSlot(s.getImageId(), s.getSlot());
        }
    }

    @Override
    public ProductImage getProductImage(Long imageId) {
        ProductImage image = baseDao.selectProductImageById(imageId);
        if (image == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 이미지입니다.");
        }
        return image;
    }

    @Override
    public Path getProductImagePath(ProductImage image, boolean thumb) {
        String name = thumb && !image.getThumbFileName().isEmpty() ? image.getThumbFileName() : image.getFileName();
        // DB 값만 쓰지만 혹시 모를 경로 조작(../)은 파일명만 남겨 막는다
        Path path = productImageDir(image.getProductId()).resolve(Paths.get(name).getFileName());
        if (!Files.exists(path)) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "이미지 파일을 찾을 수 없습니다.");
        }
        return path;
    }

    private void attachImages(List<Product> products) {
        if (products.isEmpty()) {
            return;
        }
        Map<Long, List<ProductImage>> byProduct = new HashMap<>();
        List<Long> ids = products.stream().map(Product::getProductId).toList();
        for (ProductImage image : baseDao.selectProductImagesByProductIds(ids)) {
            byProduct.computeIfAbsent(image.getProductId(), k -> new ArrayList<>()).add(image);
        }
        products.forEach(p -> p.setImages(byProduct.getOrDefault(p.getProductId(), List.of())));
    }

    private void normalizeProduct(Product p) {
        p.setProductCode(trim(p.getProductCode()).toUpperCase());
        p.setPartNo(trim(p.getPartNo()));
        p.setProductName(trim(p.getProductName()));
        p.setMaterial(trim(p.getMaterial()).toUpperCase());
        p.setSpec(trim(p.getSpec()));
        p.setPriceUnit(trim(p.getPriceUnit()).toUpperCase());
        p.setSurfaceHardUnit(trim(p.getSurfaceHardUnit()).toUpperCase());
        p.setCoreHardUnit(trim(p.getCoreHardUnit()).toUpperCase());
        p.setRemark(trim(p.getRemark()));
        p.setUseYn(trim(p.getUseYn()).toUpperCase());
        p.setRegUserName(trim(p.getRegUserName()));
        if (p.getPriceUnit().isEmpty()) {
            p.setPriceUnit("KG");
        }
        if (p.getSurfaceHardUnit().isEmpty()) {
            p.setSurfaceHardUnit("HRC");
        }
        if (p.getCoreHardUnit().isEmpty()) {
            p.setCoreHardUnit("HRC");
        }
        if (p.getUseYn().isEmpty()) {
            p.setUseYn("Y");
        }
    }

    private void validateProduct(Product p, Long excludeId) {
        if (p.getVendorId() == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "거래처를 선택해주세요.");
        }
        if (baseDao.selectVendorById(p.getVendorId()) == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "존재하지 않는 거래처입니다.");
        }
        if (p.getPartNo().isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "품번을 입력해주세요.");
        }
        if (p.getProductName().isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "품명을 입력해주세요.");
        }
        Product dup = baseDao.selectProductByVendorPart(p.getVendorId(), p.getPartNo(), excludeId);
        if (dup != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "같은 거래처에 이미 등록된 품번입니다. (" + dup.getProductCode() + " " + dup.getProductName() + ")");
        }
        if (!PRICE_UNITS.contains(p.getPriceUnit())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "단가 기준은 kg당 또는 개당이어야 합니다.");
        }
        if (!HARDNESS_UNITS.contains(p.getSurfaceHardUnit()) || !HARDNESS_UNITS.contains(p.getCoreHardUnit())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "경도 단위는 HRC/HV/HB/HRB 중 하나여야 합니다.");
        }
        if (!"Y".equals(p.getUseYn()) && !"N".equals(p.getUseYn())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "사용여부는 Y 또는 N이어야 합니다.");
        }
        requireNonNegative(p.getChargeWeightKg(), "장입량");
        requireNonNegative(p.getUnitWeightG(), "중량");
        requireNonNegative(p.getUnitPrice(), "단가");
        requireRange(p.getSurfaceHardMin(), p.getSurfaceHardMax(), "표면경도");
        requireRange(p.getCoreHardMin(), p.getCoreHardMax(), "심부경도");
        requireRange(p.getCaseDepthMin(), p.getCaseDepthMax(), "침탄깊이");
    }

    private static void requireNonNegative(BigDecimal v, String label) {
        if (v != null && v.signum() < 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, label + "에는 0 이상의 값을 입력해주세요.");
        }
    }

    private static void requireRange(BigDecimal min, BigDecimal max, String label) {
        requireNonNegative(min, label + " 하한");
        requireNonNegative(max, label + " 상한");
        if (min != null && max != null && min.compareTo(max) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, label + " 하한이 상한보다 큽니다.");
        }
    }

    private Path productImageDir(Long productId) {
        return Paths.get(productImageRoot, "product", String.valueOf(productId));
    }

    private void deleteImageFilesQuietly(ProductImage image) {
        Path dir = productImageDir(image.getProductId());
        try {
            Files.deleteIfExists(dir.resolve(image.getFileName()));
            if (image.getThumbFileName() != null && !image.getThumbFileName().isEmpty()) {
                Files.deleteIfExists(dir.resolve(image.getThumbFileName()));
            }
        } catch (IOException ignored) {
            // 파일 정리 실패는 DB 처리를 되돌릴 이유가 아니다 — 남은 파일은 디스크에만 남는다
        }
    }

    private static void deleteDirectoryQuietly(Path dir) {
        if (!Files.exists(dir)) {
            return;
        }
        try (var paths = Files.walk(dir)) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // 위와 같은 이유로 무시
                }
            });
        } catch (IOException ignored) {
            // 위와 같은 이유로 무시
        }
    }

    // ===================== 패턴관리 (base_pattern / base_pattern_hist) =====================

    /** 변경 이력에 남길 항목: 화면에 보이는 이름 → 값. 순서대로 이력 줄이 쌓인다. */
    private static final List<Map.Entry<String, Function<Pattern, Object>>> PATTERN_HIST_FIELDS = List.of(
            Map.entry("패턴명", Pattern::getPatternName),
            Map.entry("제품", pt -> pt.getPartNo() == null ? null : pt.getPartNo() + " " + pt.getProductName()),
            Map.entry("호기", pt -> pt.getEquipCode() == null || pt.getEquipCode().isEmpty() ? "공통" : pt.getEquipCode()),
            Map.entry("장입량(kg)", Pattern::getChargeWeightKg),
            Map.entry("퀜칭로 1존", Pattern::getQ1Zone),
            Map.entry("퀜칭로 2존", Pattern::getQ2Zone),
            Map.entry("퀜칭로 3존", Pattern::getQ3Zone),
            Map.entry("퀜칭로 4존", Pattern::getQ4Zone),
            Map.entry("퀜칭로 5존", Pattern::getQ5Zone),
            Map.entry("퀜칭로 속도", Pattern::getQuenchSpeed),
            Map.entry("CP(%)", Pattern::getCp),
            Map.entry("템퍼링로 1존", Pattern::getT1Zone),
            Map.entry("템퍼링로 2존", Pattern::getT2Zone),
            Map.entry("템퍼링로 3존", Pattern::getT3Zone),
            Map.entry("템퍼링로 4존", Pattern::getT4Zone),
            Map.entry("템퍼링로 5존", Pattern::getT5Zone),
            Map.entry("템퍼링로 속도", Pattern::getTemperSpeed),
            Map.entry("속도 단위", Pattern::getSpeedUnit),
            Map.entry("사용여부", pt -> "N".equals(pt.getUseYn()) ? "미사용" : "사용"),
            Map.entry("비고", Pattern::getRemark));

    @Override
    public List<Pattern> getPatternList(Long vendorId, Long productId, String useYn, String keyword, String equipCode) {
        return baseDao.selectPatternList(vendorId, productId, useYn, keyword, equipCode);
    }

    @Override
    public Pattern getPatternById(Long patternId) {
        Pattern pattern = baseDao.selectPatternById(patternId);
        if (pattern == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 패턴입니다.");
        }
        return pattern;
    }

    @Override
    @Transactional
    public Pattern createPattern(Pattern pattern) {
        normalizePattern(pattern);
        validatePattern(pattern);
        if (pattern.getPatternCode().isEmpty()) {
            pattern.setPatternCode(String.format("PT%04d", baseDao.selectPatternMaxAutoCodeNo() + 1));
        } else if (baseDao.selectPatternByCode(pattern.getPatternCode()) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미 사용 중인 패턴코드입니다.");
        }
        baseDao.insertPattern(pattern);
        Pattern created = getPatternById(pattern.getPatternId());
        writePatternHist(created, "등록", "", "", "", pattern.getRegUserName());
        return created;
    }

    @Override
    @Transactional
    public Pattern updatePattern(Long patternId, Pattern pattern) {
        Pattern before = getPatternById(patternId);
        pattern.setPatternId(patternId);
        normalizePattern(pattern);
        validatePattern(pattern);
        baseDao.updatePattern(pattern);
        Pattern after = getPatternById(patternId);

        // 바뀐 칸만 한 줄씩 남긴다 (값을 같은 형식의 문자열로 바꿔 비교 — 860 과 860.0 을 같은 값으로)
        for (Map.Entry<String, Function<Pattern, Object>> f : PATTERN_HIST_FIELDS) {
            String b = histValue(f.getValue().apply(before));
            String a = histValue(f.getValue().apply(after));
            if (!b.equals(a)) {
                writePatternHist(after, "수정", f.getKey(), b, a, pattern.getUpdUserName());
            }
        }
        return after;
    }

    @Override
    @Transactional
    public void deletePatterns(List<Long> patternIds, String userName) {
        if (patternIds == null || patternIds.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "삭제할 패턴을 선택해주세요.");
        }
        for (Long id : patternIds) {
            Pattern pattern = getPatternById(id);
            baseDao.deletePattern(id);
            // 지운 패턴도 무엇이었는지 알 수 있게 요약을 남긴다
            writePatternHist(pattern, "삭제", "", pattern.getPartNo() + " " + pattern.getPatternName(), "", trim(userName));
        }
    }

    @Override
    @Transactional
    public Map<String, Integer> bulkSavePatterns(PatternBulk bulk, String userName) {
        List<Vendor> vendors = bulk == null || bulk.getVendors() == null ? List.of() : bulk.getVendors();
        List<Product> products = bulk == null || bulk.getProducts() == null ? List.of() : bulk.getProducts();
        List<Pattern> patterns = bulk == null || bulk.getPatterns() == null ? List.of() : bulk.getPatterns();
        if (vendors.isEmpty() && products.isEmpty() && patterns.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "올릴 내용이 없습니다.");
        }
        String user = trim(userName);
        Map<String, Integer> result = new HashMap<>();

        // 1) 거래처 — 엑셀에서 다루는 칸만 덮어쓴다(팩스 · 상세주소 등 화면에서만 넣는 칸은 그대로)
        Map<String, Long> vendorIdByName = vendorIdsByName();
        // 거래처명 겹침은 저장이 다 끝난 뒤 모습으로 검사한다(두 거래처 이름 맞바꾸기, 바꾼 옛 이름을 새 거래처가 쓰는 것도 허용)
        Set<Long> touched = new HashSet<>();
        vendors.forEach(v -> { if (v.getVendorId() != null) touched.add(v.getVendorId()); });
        Map<String, String> finalNames = new HashMap<>();
        for (Vendor v : baseDao.selectVendorList(null, null, null)) {
            if (!touched.contains(v.getVendorId())) {
                finalNames.putIfAbsent(nameKey(v.getVendorName()), "거래처 " + v.getVendorCode());
            }
        }
        for (Vendor v : vendors) {
            String prev = finalNames.putIfAbsent(nameKey(v.getVendorName()), trim(v.getRowRef()));
            if (prev != null && !nameKey(v.getVendorName()).isEmpty()) {
                rowGuard(v.getRowRef(), () -> {
                    throw new BusinessException(ErrorCode.INVALID_PARAMETER, "거래처명 \"" + trim(v.getVendorName()) + "\"이(가) " + prev + "와(과) 겹칩니다.");
                });
            }
        }
        for (Vendor v : vendors) {
            rowGuard(v.getRowRef(), () -> {
                if (v.getVendorId() != null) {
                    Vendor cur = getVendorById(v.getVendorId());
                    cur.setVendorName(v.getVendorName());
                    cur.setVendorType(v.getVendorType());
                    cur.setBizNo(v.getBizNo());
                    cur.setCeoName(v.getCeoName());
                    cur.setTel(v.getTel());
                    cur.setManagerName(v.getManagerName());
                    cur.setManagerPhone(v.getManagerPhone());
                    cur.setAddress(v.getAddress());
                    cur.setRemark(v.getRemark());
                    updateVendor(cur.getVendorId(), cur);
                    result.merge("vendorUpdated", 1, Integer::sum);
                } else {
                    v.setRegUserName(user);
                    Vendor created = createVendor(v);
                    vendorIdByName.put(nameKey(created.getVendorName()), created.getVendorId());
                    result.merge("vendorCreated", 1, Integer::sum);
                }
            });
        }
        vendorIdByName.putAll(vendorIdsByName()); // 이름을 바꾼 거래처까지 최신으로

        // 2) 제품 — 새 거래처의 제품은 거래처명으로 ID를 찾는다. 경도 하한 · 상한은 엑셀 값으로, 경도 단위 · 단가 · 이미지는 그대로
        for (Product p : products) {
            rowGuard(p.getRowRef(), () -> {
                if (p.getVendorId() == null) {
                    p.setVendorId(vendorIdByName.get(nameKey(p.getVendorName())));
                    if (p.getVendorId() == null) {
                        throw new BusinessException(ErrorCode.INVALID_PARAMETER, "거래처 \"" + trim(p.getVendorName()) + "\"을(를) 찾을 수 없습니다.");
                    }
                }
                if (p.getProductId() != null) {
                    Product cur = getProductById(p.getProductId());
                    cur.setVendorId(p.getVendorId());
                    cur.setPartNo(p.getPartNo());
                    cur.setProductName(p.getProductName());
                    cur.setMaterial(p.getMaterial());
                    cur.setSpec(p.getSpec());
                    cur.setChargeWeightKg(p.getChargeWeightKg());
                    cur.setSurfaceHardMin(p.getSurfaceHardMin());
                    cur.setSurfaceHardMax(p.getSurfaceHardMax());
                    cur.setCoreHardMin(p.getCoreHardMin());
                    cur.setCoreHardMax(p.getCoreHardMax());
                    cur.setCaseDepthMin(p.getCaseDepthMin());
                    cur.setCaseDepthMax(p.getCaseDepthMax());
                    cur.setRemark(p.getRemark());
                    updateProduct(cur.getProductId(), cur);
                    result.merge("productUpdated", 1, Integer::sum);
                } else {
                    p.setRegUserName(user);
                    createProduct(p);
                    result.merge("productCreated", 1, Integer::sum);
                }
            });
        }
        Map<String, Long> productIdByKey = new HashMap<>();
        for (Product p : baseDao.selectProductList(null, null, null)) {
            productIdByKey.putIfAbsent(p.getVendorId() + "|" + nameKey(p.getPartNo()), p.getProductId());
        }

        // 3) 패턴 — 새 제품의 패턴은 거래처명 + 품번으로 제품 ID를 찾는다
        for (Pattern t : patterns) {
            rowGuard(t.getRowRef(), () -> {
                if (t.getProductId() == null) {
                    Long vid = vendorIdByName.get(nameKey(t.getVendorName()));
                    t.setProductId(vid == null ? null : productIdByKey.get(vid + "|" + nameKey(t.getPartNo())));
                    if (t.getProductId() == null) {
                        throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                                "제품(거래처 " + trim(t.getVendorName()) + " · 품번 " + trim(t.getPartNo()) + ")을 찾을 수 없습니다.");
                    }
                }
                if (t.getPatternId() != null) {
                    t.setUpdUserName(user);
                    updatePattern(t.getPatternId(), t);
                    result.merge("updated", 1, Integer::sum);
                } else {
                    t.setRegUserName(user);
                    createPattern(t);
                    result.merge("created", 1, Integer::sum);
                }
            });
        }
        return result;
    }

    /** 거래처명(공백 · 대소문자 무시) → ID */
    private Map<String, Long> vendorIdsByName() {
        Map<String, Long> map = new HashMap<>();
        for (Vendor v : baseDao.selectVendorList(null, null, null)) {
            map.putIfAbsent(nameKey(v.getVendorName()), v.getVendorId());
        }
        return map;
    }

    private static String nameKey(String s) {
        return trim(s).toLowerCase().replaceAll("\\s+", "");
    }

    /** 어느 시트 몇 행에서 막혔는지 붙여서 다시 던진다 — 트랜잭션이라 앞서 넣은 줄도 모두 되돌려진다 */
    private static void rowGuard(String rowRef, Runnable work) {
        try {
            work.run();
        } catch (BusinessException e) {
            String where = trim(rowRef).isEmpty() ? "" : rowRef + ": ";
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, where + e.getMessage());
        }
    }

    @Override
    public List<PatternHist> getPatternHistory(Long patternId) {
        return baseDao.selectPatternHist(patternId);
    }

    private void writePatternHist(Pattern pattern, String action, String label, String before, String after, String userName) {
        PatternHist h = new PatternHist();
        h.setPatternId(pattern.getPatternId());
        h.setPatternCode(pattern.getPatternCode());
        h.setAction(action);
        h.setFieldLabel(label);
        h.setBeforeValue(cut(before, 200));
        h.setAfterValue(cut(after, 200));
        h.setUserName(trim(userName));
        baseDao.insertPatternHist(h);
    }

    private static String histValue(Object v) {
        if (v == null) {
            return "";
        }
        if (v instanceof BigDecimal d) {
            return d.stripTrailingZeros().toPlainString();
        }
        return v.toString().trim();
    }

    private static String cut(String s, int max) {
        return s == null ? "" : (s.length() > max ? s.substring(0, max) : s);
    }

    private void normalizePattern(Pattern p) {
        p.setPatternCode(trim(p.getPatternCode()).toUpperCase());
        p.setPatternName(trim(p.getPatternName()));
        p.setEquipCode(trim(p.getEquipCode()).toUpperCase());
        p.setSpeedUnit(trim(p.getSpeedUnit()));
        p.setRemark(trim(p.getRemark()));
        p.setUseYn(trim(p.getUseYn()).toUpperCase());
        p.setRegUserName(trim(p.getRegUserName()));
        p.setUpdUserName(trim(p.getUpdUserName()));
        if (p.getSpeedUnit().isEmpty()) {
            p.setSpeedUnit("Hz");
        }
        if (p.getUseYn().isEmpty()) {
            p.setUseYn("Y");
        }
    }

    private void validatePattern(Pattern p) {
        if (p.getProductId() == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "제품을 선택해주세요.");
        }
        if (baseDao.selectProductById(p.getProductId()) == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "존재하지 않는 제품입니다.");
        }
        if (!SPEED_UNITS.contains(p.getSpeedUnit())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "속도 단위는 Hz, mm/min, m/h 중 하나여야 합니다.");
        }
        if (!"Y".equals(p.getUseYn()) && !"N".equals(p.getUseYn())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "사용여부는 Y 또는 N이어야 합니다.");
        }
        requireNonNegative(p.getChargeWeightKg(), "장입량");
        BigDecimal[] temps = {p.getQ1Zone(), p.getQ2Zone(), p.getQ3Zone(), p.getQ4Zone(), p.getQ5Zone(),
                p.getT1Zone(), p.getT2Zone(), p.getT3Zone(), p.getT4Zone(), p.getT5Zone()};
        for (BigDecimal t : temps) {
            if (t != null && (t.signum() < 0 || t.compareTo(MAX_FURNACE_TEMP) > 0)) {
                throw new BusinessException(ErrorCode.INVALID_PARAMETER, "존 온도는 0~1,500℃ 사이로 입력해주세요.");
            }
        }
        if (p.getCp() != null && (p.getCp().signum() < 0 || p.getCp().compareTo(MAX_CP) > 0)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "CP는 0~3% 사이로 입력해주세요.");
        }
        requireNonNegative(p.getQuenchSpeed(), "퀜칭로 속도");
        requireNonNegative(p.getTemperSpeed(), "템퍼링로 속도");
    }

    /**
     * 사용자의 실제 권한 = 소속 권한 그룹의 메뉴 권한. 그룹이 없으면 모든 메뉴가 권한 없음.
     * (예전 사용자별 권한 base_auth는 2026-11-30 그룹 방식으로 바꾸면서 판정에 쓰지 않는다)
     */
    @Override
    public List<AuthMenuItem> getAuthMenuItems(Long userId) {
        User user = baseDao.selectUserById(userId);
        if (user == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 사용자입니다.");
        }
        // 그룹이 없거나 '사용 안 함' 그룹이면 모든 메뉴 권한 없음
        AuthGroup group = user.getGroupId() == null ? null : baseDao.selectAuthGroupById(user.getGroupId());
        List<Auth> grants = group == null || "N".equals(group.getUseYn()) ? List.of() : baseDao.selectAuthGroupMenus(group.getGroupId());
        return toMenuItems(grants);
    }

    /** 메뉴 트리(하드코딩) 전체에 저장된 권한을 덮어 화면용 행 목록으로 */
    private List<AuthMenuItem> toMenuItems(List<Auth> grants) {
        Map<String, Auth> grantByPath = new HashMap<>();
        for (Auth auth : grants) {
            grantByPath.put(auth.getMenuPath(), auth);
        }
        List<AuthMenuItem> items = new ArrayList<>();
        for (MenuGroup group : menuService.getMenuTree()) {
            for (MenuItem menu : group.getMenus()) {
                AuthMenuItem item = new AuthMenuItem(group.getCategory(), menu.getName(), menu.getPath());
                Auth grant = grantByPath.get(menu.getPath());
                if (grant != null) {
                    item.setCanCreate(grant.isCanCreate());
                    item.setCanRead(grant.isCanRead());
                    item.setCanUpdate(grant.isCanUpdate());
                    item.setCanDelete(grant.isCanDelete());
                }
                items.add(item);
            }
        }
        return items;
    }

    /** 사용자 저장 때 groupId — null: 그대로 둠, 0: 그룹 없음, 그 밖: 있는 그룹인지 확인 */
    private void normalizeUserGroup(User user) {
        Long gid = user.getGroupId();
        if (gid == null) {
            return;
        }
        if (gid == 0L) {
            user.setGroupId(null);
            user.setClearGroup(true);
            return;
        }
        if (baseDao.selectAuthGroupById(gid) == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "존재하지 않는 권한 그룹입니다.");
        }
    }

    // ===================== 하위 설비 =====================

    private static final java.util.Set<String> UNIT_STATUSES = java.util.Set.of("가동", "정지", "고장", "점검", "유지보수");

    @Override
    public List<EquipmentUnit> getEquipmentUnits(Long equipId) {
        getEquipmentById(equipId);
        return baseDao.selectUnitsByEquip(equipId);
    }

    @Override
    @Transactional
    public EquipmentUnit createEquipmentUnit(Long equipId, EquipmentUnit unit) {
        getEquipmentById(equipId);
        unit.setEquipId(equipId);
        normalizeUnit(unit);
        if (baseDao.selectUnitByName(equipId, unit.getUnitName()) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "같은 이름의 하위 설비가 이미 있습니다.");
        }
        if (unit.getSortOrder() == null) {
            unit.setSortOrder(baseDao.selectUnitMaxSort(equipId) + 1);
        }
        baseDao.insertUnit(unit);
        return baseDao.selectUnitById(unit.getUnitId());
    }

    @Override
    @Transactional
    public EquipmentUnit updateEquipmentUnit(Long unitId, EquipmentUnit unit) {
        EquipmentUnit old = baseDao.selectUnitById(unitId);
        if (old == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 하위 설비입니다.");
        }
        unit.setUnitId(unitId);
        unit.setEquipId(old.getEquipId());
        normalizeUnit(unit);
        EquipmentUnit same = baseDao.selectUnitByName(old.getEquipId(), unit.getUnitName());
        if (same != null && !same.getUnitId().equals(unitId)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "같은 이름의 하위 설비가 이미 있습니다.");
        }
        if (unit.getSortOrder() == null) {
            unit.setSortOrder(old.getSortOrder());
        }
        baseDao.updateUnit(unit);
        return baseDao.selectUnitById(unitId);
    }

    @Override
    @Transactional
    public void deleteEquipmentUnit(Long unitId) {
        if (baseDao.selectUnitById(unitId) == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 하위 설비입니다.");
        }
        baseDao.deleteUnit(unitId);
    }

    /** 기본 구성 — 하위 설비가 하나도 없는 호기에만. 전세척 · 소입로 n존 · 유조 · 유절 · 중간세척 · 소려로 n존 · 방청 */
    @Override
    @Transactional
    public List<EquipmentUnit> seedEquipmentUnits(Long equipId, int quenchZones, int temperZones, String userName) {
        getEquipmentById(equipId);
        if (!baseDao.selectUnitsByEquip(equipId).isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미 하위 설비가 있습니다. 하나씩 추가해주세요.");
        }
        if (quenchZones < 0 || quenchZones > 10 || temperZones < 0 || temperZones > 10) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "존 수는 0~10 사이로 입력해주세요.");
        }
        List<String[]> plan = new java.util.ArrayList<>();
        plan.add(new String[] {"전세척", "전세척", null});
        for (int i = 1; i <= quenchZones; i++) {
            plan.add(new String[] {"소입로 " + i + "존", "소입로", String.valueOf(i)});
        }
        plan.add(new String[] {"유조", "유조", null});
        plan.add(new String[] {"유절", "유절", null});
        plan.add(new String[] {"중간세척", "중간세척", null});
        for (int i = 1; i <= temperZones; i++) {
            plan.add(new String[] {"소려로 " + i + "존", "소려로", String.valueOf(i)});
        }
        plan.add(new String[] {"방청", "방청", null});
        int order = 1;
        for (String[] p : plan) {
            EquipmentUnit u = new EquipmentUnit();
            u.setEquipId(equipId);
            u.setUnitName(p[0]);
            u.setUnitType(p[1]);
            u.setZoneNo(p[2] == null ? null : Integer.valueOf(p[2]));
            u.setSortOrder(order++);
            u.setRegUserName(userName);
            normalizeUnit(u);
            baseDao.insertUnit(u);
        }
        return baseDao.selectUnitsByEquip(equipId);
    }

    private void normalizeUnit(EquipmentUnit u) {
        u.setUnitName(trim(u.getUnitName()));
        if (u.getUnitName().isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "하위 설비명을 입력해주세요.");
        }
        if (u.getUnitName().length() > 50) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "하위 설비명은 50자까지 입력할 수 있습니다.");
        }
        u.setUnitType(trim(u.getUnitType()));
        if (u.getUnitType().length() > 20) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "구분은 20자까지 입력할 수 있습니다.");
        }
        if (u.getZoneNo() != null && (u.getZoneNo() < 1 || u.getZoneNo() > 20)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "존 번호는 1~20 사이로 입력해주세요.");
        }
        u.setUnitStatus(trim(u.getUnitStatus()));
        if (u.getUnitStatus().isEmpty()) {
            u.setUnitStatus("가동");
        }
        if (!UNIT_STATUSES.contains(u.getUnitStatus())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "상태는 가동 · 정지 · 고장 · 점검 · 유지보수 중 하나입니다.");
        }
        u.setMaker(limitText(trim(u.getMaker()), 100));
        u.setModelName(limitText(trim(u.getModelName()), 100));
        u.setRemark(limitText(trim(u.getRemark()), 300));
        u.setUseYn("N".equalsIgnoreCase(trim(u.getUseYn())) ? "N" : "Y");
        u.setRegUserName(limitText(trim(u.getRegUserName()), 50));
        u.setUpdUserName(limitText(trim(u.getUpdUserName()), 50));
    }

    private static String limitText(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }

    // ===================== 부서 =====================

    @Override
    public List<Dept> getDeptList() {
        return baseDao.selectDeptList();
    }

    @Override
    @Transactional
    public Dept createDept(Dept dept) {
        String name = deptName(dept);
        if (baseDao.selectDeptByName(name) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "같은 이름의 부서가 이미 있습니다.");
        }
        dept.setDeptName(name);
        if (dept.getSortOrder() == null) {
            dept.setSortOrder(0);
        }
        if (dept.getUseYn() == null || dept.getUseYn().isBlank()) {
            dept.setUseYn("Y");
        }
        baseDao.insertDept(dept);
        // 부서를 만들면 사용자권한 화면에도 같은 이름의 권한 그룹이 생긴다(메뉴 권한은 비어 있음 — 사용자권한에서 준다)
        if (baseDao.selectAuthGroupByName(name) == null) {
            AuthGroup g = new AuthGroup();
            g.setGroupName(name);
            g.setDescription("부서");
            g.setUseYn("Y");
            baseDao.insertAuthGroup(g);
        }
        return baseDao.selectDeptById(dept.getDeptId());
    }

    /** 이름을 바꾸면 그 부서 이름을 쓰던 사용자도 함께 바꾼다 */
    @Override
    @Transactional
    public Dept updateDept(Long deptId, Dept dept) {
        Dept existing = baseDao.selectDeptById(deptId);
        if (existing == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 부서입니다.");
        }
        String name = deptName(dept);
        Dept same = baseDao.selectDeptByName(name);
        if (same != null && !same.getDeptId().equals(deptId)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "같은 이름의 부서가 이미 있습니다.");
        }
        dept.setDeptId(deptId);
        dept.setDeptName(name);
        if (dept.getSortOrder() == null) {
            dept.setSortOrder(existing.getSortOrder());
        }
        if (dept.getUseYn() == null || dept.getUseYn().isBlank()) {
            dept.setUseYn(existing.getUseYn());
        }
        baseDao.updateDept(dept);
        if (!name.equals(existing.getDeptName())) {
            baseDao.renameDeptUsers(existing.getDeptName(), name);
            // 같은 이름의 권한 그룹도 새 이름으로(새 이름의 그룹이 이미 있으면 그대로 둔다)
            AuthGroup g = baseDao.selectAuthGroupByName(existing.getDeptName());
            if (g != null && baseDao.selectAuthGroupByName(name) == null) {
                g.setGroupName(name);
                baseDao.updateAuthGroup(g);
            }
        }
        return baseDao.selectDeptById(deptId);
    }

    /** 사용자가 있는 부서는 지우지 않는다 — 먼저 다른 부서로 옮기게 한다 */
    @Override
    @Transactional
    public void deleteDept(Long deptId) {
        Dept existing = baseDao.selectDeptById(deptId);
        if (existing == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 부서입니다.");
        }
        if (existing.getUserCount() != null && existing.getUserCount() > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "'" + existing.getDeptName() + "' 부서에 사용자 " + existing.getUserCount() + "명이 있어 삭제할 수 없습니다. 먼저 다른 부서로 옮기세요.");
        }
        baseDao.deleteDept(deptId);
        // 같은 이름의 권한 그룹은 속한 사용자가 없을 때만 함께 지운다
        AuthGroup g = baseDao.selectAuthGroupByName(existing.getDeptName());
        if (g != null) {
            AuthGroup full = baseDao.selectAuthGroupById(g.getGroupId());
            if (full != null && (full.getMemberCount() == null || full.getMemberCount() == 0)) {
                baseDao.deleteAuthGroupMenus(g.getGroupId());
                baseDao.deleteAuthGroup(g.getGroupId());
            }
        }
    }

    private String deptName(Dept dept) {
        String name = dept.getDeptName() == null ? "" : dept.getDeptName().trim();
        if (name.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "부서 이름을 입력해주세요.");
        }
        if (name.length() > 50) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "부서 이름은 50자까지 입력할 수 있습니다.");
        }
        return name;
    }

    // ===================== 권한 그룹 =====================

    @Override
    public List<AuthGroup> getAuthGroupList() {
        return baseDao.selectAuthGroupList();
    }

    @Override
    @Transactional
    public AuthGroup createAuthGroup(AuthGroup group) {
        validateAuthGroup(group, null);
        if (group.getUseYn() == null || group.getUseYn().isBlank()) {
            group.setUseYn("Y");
        }
        baseDao.insertAuthGroup(group);
        return baseDao.selectAuthGroupById(group.getGroupId());
    }

    @Override
    @Transactional
    public AuthGroup updateAuthGroup(Long groupId, AuthGroup group) {
        AuthGroup existing = requireAuthGroup(groupId);
        group.setGroupId(groupId);
        validateAuthGroup(group, groupId);
        if (group.getUseYn() == null || group.getUseYn().isBlank()) {
            group.setUseYn(existing.getUseYn());
        }
        baseDao.updateAuthGroup(group);
        return baseDao.selectAuthGroupById(groupId);
    }

    @Override
    @Transactional
    public void deleteAuthGroup(Long groupId) {
        requireAuthGroup(groupId);
        baseDao.deleteAuthGroup(groupId);
    }

    @Override
    public List<AuthMenuItem> getAuthGroupMenus(Long groupId) {
        requireAuthGroup(groupId);
        return toMenuItems(baseDao.selectAuthGroupMenus(groupId));
    }

    @Override
    @Transactional
    public void saveAuthGroupMenus(Long groupId, List<AuthMenuItem> items) {
        requireAuthGroup(groupId);
        baseDao.deleteAuthGroupMenus(groupId);
        baseDao.insertAuthGroupMenus(groupId, items);
    }

    @Override
    @Transactional
    public void assignAuthGroupMembers(Long groupId, List<Long> userIds) {
        requireAuthGroup(groupId);
        baseDao.assignAuthGroupMembers(groupId, userIds);
    }

    @Override
    @Transactional
    public void removeAuthGroupMember(Long groupId, Long userId) {
        requireAuthGroup(groupId);
        baseDao.removeAuthGroupMember(groupId, userId);
    }

    private AuthGroup requireAuthGroup(Long groupId) {
        AuthGroup g = groupId == null ? null : baseDao.selectAuthGroupById(groupId);
        if (g == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 권한 그룹입니다.");
        }
        return g;
    }

    private void validateAuthGroup(AuthGroup group, Long selfId) {
        String name = group.getGroupName() == null ? "" : group.getGroupName().trim();
        if (name.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "그룹 이름을 입력해주세요.");
        }
        if (name.length() > 50) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "그룹 이름은 50자까지 입력할 수 있습니다.");
        }
        AuthGroup same = baseDao.selectAuthGroupByName(name);
        if (same != null && !same.getGroupId().equals(selfId)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "같은 이름의 그룹이 이미 있습니다.");
        }
        group.setGroupName(name);
        if (group.getDescription() != null) {
            group.setDescription(group.getDescription().trim());
        }
    }

    @Override
    @Transactional
    public void saveAuthMenuItems(Long userId, List<AuthMenuItem> items) {
        if (baseDao.selectUserById(userId) == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 사용자입니다.");
        }
        baseDao.deleteAuthByUserId(userId);
        baseDao.insertAuthList(userId, items);
    }

    @Override
    public PageResponse<LoginHist> getLoginHistList(int page, int size, String keyword) {
        int pageNum = Paging.normalizePage(page);
        int pageSize = Paging.normalizeSize(size);
        List<LoginHist> content = baseDao.selectLoginHistList(Paging.offset(pageNum, pageSize), pageSize, keyword);
        // 예전에 서버 PC에서 접속해 127.0.0.1로 남은 기록도 그 PC의 IP로 보여 준다(저장된 값은 그대로)
        content.forEach(h -> h.setLoginIp(com.mes.common.util.LocalIp.resolve(h.getLoginIp())));
        long totalElements = baseDao.selectLoginHistCount(keyword);
        return PageResponse.of(content, pageNum, pageSize, totalElements);
    }

    @Override
    @Transactional(noRollbackFor = BusinessException.class)
    public User login(LoginRequest request, String clientIp) {
        User user = baseDao.selectUserByLoginId(request.getLoginId());

        String failReason = null;
        if (user == null) {
            failReason = "존재하지 않는 아이디";
        } else if (!"Y".equals(user.getUseYn())) {
            failReason = "비활성화된 계정";
        } else if (!passwordEncoder.matches(request.getPassword(), user.getPassword())) {
            failReason = "비밀번호 불일치";
        }
        boolean success = failReason == null;

        LoginHist hist = new LoginHist();
        hist.setLoginId(request.getLoginId());
        hist.setUserName(user != null ? user.getUserName() : null);
        hist.setLoginIp(com.mes.common.util.LocalIp.resolve(clientIp)); // 서버 PC에서 접속하면 127.0.0.1 대신 그 PC의 IP
        hist.setSuccessYn(success ? "Y" : "N");
        hist.setFailReason(failReason);
        baseDao.insertLoginHist(hist);

        if (!success) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "아이디 또는 비밀번호가 일치하지 않습니다.");
        }
        user.setPassword(null);
        return user;
    }

    // ===================== 설비관리 (base_equipment) =====================

    @Override
    public List<Equipment> getEquipmentList(String equipStatus, String useYn, String keyword) {
        return baseDao.selectEquipmentList(equipStatus, useYn, keyword);
    }

    @Override
    public Equipment getEquipmentById(Long equipId) {
        Equipment equipment = baseDao.selectEquipmentById(equipId);
        if (equipment == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 설비입니다.");
        }
        return equipment;
    }

    @Override
    @Transactional
    public Equipment createEquipment(Equipment equipment) {
        normalizeEquipment(equipment);
        if (equipment.getEquipCode().isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "설비코드를 입력해주세요.");
        }
        if (baseDao.selectEquipmentByCode(equipment.getEquipCode()) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미 사용 중인 설비코드입니다.");
        }
        validateEquipment(equipment);
        baseDao.insertEquipment(equipment);
        return baseDao.selectEquipmentById(equipment.getEquipId());
    }

    @Override
    @Transactional
    public Equipment updateEquipment(Long equipId, Equipment equipment) {
        getEquipmentById(equipId);
        equipment.setEquipId(equipId);
        normalizeEquipment(equipment);
        validateEquipment(equipment);
        baseDao.updateEquipment(equipment);
        return baseDao.selectEquipmentById(equipId);
    }

    @Override
    @Transactional
    public void deleteEquipments(List<Long> equipIds) {
        if (equipIds == null || equipIds.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "삭제할 설비를 선택해주세요.");
        }
        if (baseDao.countDowntimeByEquipIds(equipIds) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "비가동 내역이 있는 설비는 삭제할 수 없습니다. 사용여부를 '미사용'으로 바꿔주세요.");
        }
        equipIds.forEach(baseDao::deleteEquipment);
    }

    private void normalizeEquipment(Equipment e) {
        e.setEquipCode(trim(e.getEquipCode()).toUpperCase());
        e.setEquipName(trim(e.getEquipName()));
        e.setEquipType(trim(e.getEquipType()));
        e.setMaker(trim(e.getMaker()));
        e.setModelName(trim(e.getModelName()));
        e.setManagerName(trim(e.getManagerName()));
        e.setEquipStatus(trim(e.getEquipStatus()));
        e.setPlcModel(trim(e.getPlcModel()));
        e.setPlcIp(trim(e.getPlcIp()));
        e.setPlcProtocol(trim(e.getPlcProtocol()));
        e.setRemark(trim(e.getRemark()));
        e.setUseYn(trim(e.getUseYn()).toUpperCase());
        e.setRegUserName(trim(e.getRegUserName()));
        if (e.getEquipStatus().isEmpty()) {
            e.setEquipStatus("가동");
        }
        if (e.getUseYn().isEmpty()) {
            e.setUseYn("Y");
        }
    }

    private void validateEquipment(Equipment e) {
        if (e.getEquipName().isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "설비명을 입력해주세요.");
        }
        if (!EQUIP_STATUSES.contains(e.getEquipStatus())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "설비상태는 가동/정지/고장/점검/유지보수 중 하나여야 합니다.");
        }
        if (!e.getPlcIp().isEmpty() && !e.getPlcIp().matches(IPV4)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "PLC IP 형식이 올바르지 않습니다. (예: 192.168.10.11)");
        }
        if (e.getInstallDate() != null && e.getStartDate() != null && e.getStartDate().isBefore(e.getInstallDate())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "가동 개시일은 설치일보다 빠를 수 없습니다.");
        }
        if (!"Y".equals(e.getUseYn()) && !"N".equals(e.getUseYn())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "사용여부는 Y 또는 N이어야 합니다.");
        }
    }

    // ===================== 비가동 사유 기준정보 (base_downtime_reason) =====================

    @Override
    public List<DowntimeReason> getDowntimeReasonList(String reasonType, String useYn) {
        return baseDao.selectDowntimeReasonList(reasonType, useYn);
    }

    @Override
    @Transactional
    public DowntimeReason createDowntimeReason(DowntimeReason reason) {
        normalizeReason(reason);
        String[] who = resolveUser(reason.getRegUserId(), reason.getRegUserName());
        reason.setRegUserId(who[0]);
        reason.setRegUserName(who[1]);
        validateReason(reason);
        if (reason.getReasonCode().isEmpty()) {
            reason.setReasonCode(String.format("DR%03d", baseDao.selectDowntimeReasonMaxAutoCodeNo() + 1));
        } else if (baseDao.selectDowntimeReasonByCode(reason.getReasonCode()) != null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "이미 사용 중인 사유코드입니다.");
        }
        baseDao.insertDowntimeReason(reason);
        return baseDao.selectDowntimeReasonById(reason.getReasonId());
    }

    @Override
    @Transactional
    public DowntimeReason updateDowntimeReason(Long reasonId, DowntimeReason reason) {
        if (baseDao.selectDowntimeReasonById(reasonId) == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 비가동 사유입니다.");
        }
        reason.setReasonId(reasonId);
        normalizeReason(reason);
        validateReason(reason);
        String[] who = resolveUser(reason.getUpdUserId(), reason.getUpdUserName());
        reason.setUpdUserId(who[0]);
        reason.setUpdUserName(who[1]);
        baseDao.updateDowntimeReason(reason);
        return baseDao.selectDowntimeReasonById(reasonId);
    }

    @Override
    @Transactional
    public void deleteDowntimeReasons(List<Long> reasonIds) {
        if (reasonIds == null || reasonIds.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "삭제할 사유를 선택해주세요.");
        }
        if (baseDao.countDowntimeByReasonIds(reasonIds) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "비가동 내역에 쓰인 사유는 삭제할 수 없습니다. 사용여부를 '미사용'으로 바꿔주세요.");
        }
        reasonIds.forEach(baseDao::deleteDowntimeReason);
    }

    private void normalizeReason(DowntimeReason r) {
        r.setReasonCode(trim(r.getReasonCode()).toUpperCase());
        r.setReasonName(trim(r.getReasonName()));
        r.setReasonType(trim(r.getReasonType()));
        String g = trim(r.getReasonGroup());
        r.setReasonGroup(g.isEmpty() ? null : (g.length() > 30 ? g.substring(0, 30) : g));
        r.setRemark(trim(r.getRemark()));
        r.setUseYn(trim(r.getUseYn()).toUpperCase());
        r.setRegUserName(trim(r.getRegUserName()));
        r.setRegUserId(trim(r.getRegUserId()));
        r.setUpdUserId(trim(r.getUpdUserId()));
        r.setUpdUserName(trim(r.getUpdUserName()));
        if (r.getReasonType().isEmpty()) {
            r.setReasonType("계획정지");
        }
        if (r.getUseYn().isEmpty()) {
            r.setUseYn("Y");
        }
        if (r.getSortOrder() == null) {
            r.setSortOrder(0);
        }
    }

    private void validateReason(DowntimeReason r) {
        if (r.getReasonName().isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "사유명을 입력해주세요.");
        }
        if (!DOWNTIME_TYPES.contains(r.getReasonType())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "구분은 계획정지/고장정지/대기/기타 중 하나여야 합니다.");
        }
        if (!"Y".equals(r.getUseYn()) && !"N".equals(r.getUseYn())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "사용여부는 Y 또는 N이어야 합니다.");
        }
    }

    // ===================== 비가동 내역 (base_downtime) =====================

    @Override
    public List<Downtime> getDowntimeList(LocalDateTime from, LocalDateTime to, Long equipId, String reasonType, String keyword) {
        return baseDao.selectDowntimeList(from, to, equipId, trim(reasonType), trim(keyword));
    }

    /** 고른 설비마다 같은 내용으로 1건씩 등록한다. 한 대라도 시간이 겹치면 전부 등록하지 않는다. */
    @Override
    @Transactional
    public List<Downtime> createDowntimes(DowntimeRequest request) {
        List<Long> equipIds = request.getEquipIds() == null ? List.of()
                : request.getEquipIds().stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (equipIds.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "설비를 하나 이상 선택해주세요.");
        }
        Downtime base = new Downtime();
        base.setReasonId(request.getReasonId());
        base.setStartDt(request.getStartDt());
        base.setEndDt(request.getEndDt());
        base.setMemo(trim(request.getMemo()));
        validateDowntime(base);

        String[] who = resolveUser(request.getRegUserId(), request.getRegUserName());
        List<Downtime> created = new java.util.ArrayList<>();
        for (Long equipId : equipIds) {
            Equipment equipment = getEquipmentById(equipId);
            if (baseDao.countDowntimeOverlap(equipId, base.getStartDt(), base.getEndDt(), null) > 0) {
                throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                        equipment.getEquipCode() + "에 같은 시간대의 비가동이 이미 등록되어 있습니다.");
            }
            Downtime d = new Downtime();
            d.setEquipId(equipId);
            d.setReasonId(base.getReasonId());
            d.setStartDt(base.getStartDt());
            d.setEndDt(base.getEndDt());
            d.setMemo(base.getMemo());
            d.setSource("MANUAL");
            d.setRegUserId(who[0]);
            d.setRegUserName(who[1]);
            baseDao.insertDowntime(d);
            created.add(baseDao.selectDowntimeById(d.getDowntimeId()));
        }
        return created;
    }

    @Override
    @Transactional
    public Downtime updateDowntime(Long downtimeId, Downtime downtime) {
        Downtime current = baseDao.selectDowntimeById(downtimeId);
        if (current == null) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "존재하지 않는 비가동 내역입니다.");
        }
        requireNotSheet(current);
        downtime.setDowntimeId(downtimeId);
        downtime.setMemo(trim(downtime.getMemo()));
        String[] who = resolveUser(downtime.getUpdUserId(), downtime.getUpdUserName());
        downtime.setUpdUserId(who[0]);
        downtime.setUpdUserName(who[1]);
        if (downtime.getEquipId() == null) {
            downtime.setEquipId(current.getEquipId());
        }
        Equipment equipment = getEquipmentById(downtime.getEquipId());
        validateDowntime(downtime);
        if (baseDao.countDowntimeOverlap(downtime.getEquipId(), downtime.getStartDt(), downtime.getEndDt(), downtimeId) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    equipment.getEquipCode() + "에 같은 시간대의 비가동이 이미 등록되어 있습니다.");
        }
        baseDao.updateDowntime(downtime);
        return baseDao.selectDowntimeById(downtimeId);
    }

    @Override
    @Transactional
    public void deleteDowntimes(List<Long> downtimeIds) {
        if (downtimeIds == null || downtimeIds.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "삭제할 비가동 내역을 선택해주세요.");
        }
        for (Long id : downtimeIds) {
            Downtime d = baseDao.selectDowntimeById(id);
            if (d != null) {
                requireNotSheet(d);
            }
        }
        downtimeIds.forEach(baseDao::deleteDowntime);
    }

    /** CHECK SHEET에서 생긴 비가동은 CHECK SHEET 행에서만 고친다(한쪽만 바뀌지 않게) */
    private static void requireNotSheet(Downtime d) {
        if ("SHEET".equals(d.getSource())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER,
                    "CHECK SHEET에서 입력한 비가동입니다. CHECK SHEET 행에서 고쳐주세요.");
        }
    }

    /**
     * 등록·수정한 사람 — 로그인 ID로 사용자를 찾아 이름은 DB 값을 쓴다(화면이 보낸 이름은 ID로 못 찾을 때만).
     * @return [로그인 ID, 이름]
     */
    private String[] resolveUser(String loginId, String fallbackName) {
        String id = trim(loginId);
        String name = trim(fallbackName);
        if (!id.isEmpty()) {
            User u = baseDao.selectUserByLoginId(id);
            if (u != null && u.getUserName() != null && !u.getUserName().isBlank()) {
                name = u.getUserName();
            }
        }
        return new String[] { id, name };
    }

    private void validateDowntime(Downtime d) {
        if (d.getReasonId() == null || baseDao.selectDowntimeReasonById(d.getReasonId()) == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "비가동 사유를 선택해주세요.");
        }
        if (d.getStartDt() == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "시작 시각을 입력해주세요.");
        }
        if (d.getEndDt() != null && !d.getEndDt().isAfter(d.getStartDt())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "종료 시각은 시작 시각보다 뒤여야 합니다.");
        }
        if (d.getStartDt().isAfter(LocalDateTime.now().plusMinutes(1))) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "시작 시각이 현재보다 뒤일 수 없습니다.");
        }
    }

}
