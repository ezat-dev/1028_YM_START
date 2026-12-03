package com.mes.dao.impl;

import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.stereotype.Repository;

import com.mes.dao.InquiryDao;
import com.mes.domain.base.Inquiry;

@Repository
public class InquiryDaoImpl implements InquiryDao {

    private final SqlSessionTemplate sqlSession;

    public InquiryDaoImpl(SqlSessionTemplate sqlSession) {
        this.sqlSession = sqlSession;
    }

    @Override
    public void insert(Inquiry inquiry) {
        sqlSession.insert("InquiryMapper.insert", inquiry);
    }
}
