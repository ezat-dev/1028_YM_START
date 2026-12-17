package com.mes.service;

import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.List;

import org.springframework.web.multipart.MultipartFile;

import com.mes.common.response.PageResponse;
import com.mes.domain.base.AuthMenuItem;
import com.mes.domain.base.Downtime;
import com.mes.domain.base.DowntimeReason;
import com.mes.domain.base.DowntimeRequest;
import com.mes.domain.base.Equipment;
import com.mes.domain.base.LoginHist;
import com.mes.domain.base.LoginRequest;
import com.mes.domain.base.Pattern;
import com.mes.domain.base.PatternHist;
import com.mes.domain.base.Product;
import com.mes.domain.base.ProductImage;
import com.mes.domain.base.User;
import com.mes.domain.base.Vendor;

public interface BaseService {

    PageResponse<User> getUserList(int page, int size, String keyword);

    User createUser(User user);

    User updateUser(Long userId, User user);

    void deleteUser(Long userId);

    List<Vendor> getVendorList(String vendorType, String useYn, String keyword);

    Vendor getVendorById(Long vendorId);

    Vendor createVendor(Vendor vendor);

    Vendor updateVendor(Long vendorId, Vendor vendor);

    void deleteVendors(List<Long> vendorIds);

    List<Product> getProductList(Long vendorId, String useYn, String keyword);

    Product getProductById(Long productId);

    Product createProduct(Product product);

    Product updateProduct(Long productId, Product product);

    void deleteProducts(List<Long> productIds);

    /** slot(1~5)에 이미지를 올린다. 이미 있으면 교체. thumb는 브라우저에서 만든 썸네일(선택). */
    ProductImage uploadProductImage(Long productId, int slot, MultipartFile file, MultipartFile thumb);

    void deleteProductImage(Long productId, Long imageId);

    /** 남겨둘 이미지들의 slot을 한 번에 다시 매긴다 (대표 이미지 변경 등). */
    void reorderProductImages(Long productId, List<ProductImage> slots);

    ProductImage getProductImage(Long imageId);

    Path getProductImagePath(ProductImage image, boolean thumb);

    List<Pattern> getPatternList(Long vendorId, Long productId, String useYn, String keyword, String equipCode);

    Pattern getPatternById(Long patternId);

    Pattern createPattern(Pattern pattern);

    Pattern updatePattern(Long patternId, Pattern pattern);

    void deletePatterns(List<Long> patternIds, String userName);

    /** 엑셀 업로드 — 한 번에 등록(patternId 없음) · 수정(patternId 있음). 한 줄이라도 실패하면 모두 되돌림. 결과: created · updated 수 */
    /** 엑셀 업로드 — 거래처 → 제품 → 패턴을 한 트랜잭션으로 등록 · 수정 (하나라도 막히면 모두 되돌림) */
    java.util.Map<String, Integer> bulkSavePatterns(com.mes.domain.base.PatternBulk bulk, String userName);

    List<PatternHist> getPatternHistory(Long patternId);

    List<AuthMenuItem> getAuthMenuItems(Long userId);

    void saveAuthMenuItems(Long userId, List<AuthMenuItem> items);

    // 하위 설비 — 호기(MBF) 아래 전세척 · 소입로 n존 · 유조 · 유절 · 중간세척 · 소려로 n존 · 방청
    List<com.mes.domain.base.EquipmentUnit> getEquipmentUnits(Long equipId);

    com.mes.domain.base.EquipmentUnit createEquipmentUnit(Long equipId, com.mes.domain.base.EquipmentUnit unit);

    com.mes.domain.base.EquipmentUnit updateEquipmentUnit(Long unitId, com.mes.domain.base.EquipmentUnit unit);

    void deleteEquipmentUnit(Long unitId);

    List<com.mes.domain.base.EquipmentUnit> seedEquipmentUnits(Long equipId, int quenchZones, int temperZones, String userName);

    // 부서 — 사용자의 부서는 base_user.dept_name 글자로 잇는다
    List<com.mes.domain.base.Dept> getDeptList();

    com.mes.domain.base.Dept createDept(com.mes.domain.base.Dept dept);

    com.mes.domain.base.Dept updateDept(Long deptId, com.mes.domain.base.Dept dept);

    void deleteDept(Long deptId);

    // 권한 그룹 — 사용자 권한 = 소속 그룹의 메뉴 권한(개인 예외 없음)
    List<com.mes.domain.base.AuthGroup> getAuthGroupList();

    com.mes.domain.base.AuthGroup createAuthGroup(com.mes.domain.base.AuthGroup group);

    com.mes.domain.base.AuthGroup updateAuthGroup(Long groupId, com.mes.domain.base.AuthGroup group);

    void deleteAuthGroup(Long groupId);

    List<AuthMenuItem> getAuthGroupMenus(Long groupId);

    void saveAuthGroupMenus(Long groupId, List<AuthMenuItem> items);

    void assignAuthGroupMembers(Long groupId, List<Long> userIds);

    void removeAuthGroupMember(Long groupId, Long userId);

    PageResponse<LoginHist> getLoginHistList(int page, int size, String keyword);

    User login(LoginRequest request, String clientIp);

    // 설비관리
    List<Equipment> getEquipmentList(String equipStatus, String useYn, String keyword);

    Equipment getEquipmentById(Long equipId);

    Equipment createEquipment(Equipment equipment);

    Equipment updateEquipment(Long equipId, Equipment equipment);

    void deleteEquipments(List<Long> equipIds);

    // 비가동 사유 기준정보
    List<DowntimeReason> getDowntimeReasonList(String reasonType, String useYn);

    DowntimeReason createDowntimeReason(DowntimeReason reason);

    DowntimeReason updateDowntimeReason(Long reasonId, DowntimeReason reason);

    void deleteDowntimeReasons(List<Long> reasonIds);

    // 비가동 내역
    List<Downtime> getDowntimeList(LocalDateTime from, LocalDateTime to, Long equipId, String reasonType, String keyword);

    List<Downtime> createDowntimes(DowntimeRequest request);

    Downtime updateDowntime(Long downtimeId, Downtime downtime);

    void deleteDowntimes(List<Long> downtimeIds);

}
