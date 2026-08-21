#!/usr/bin/env node
/**
 * 环境变量验证脚本
 * 用于检查 .env 文件配置是否正确
 */

require('dotenv').config();

console.log('🔍 环境变量配置检查\n');

let allValid = true;

// 检查必需的环境变量
const requiredEnvVars = ['AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL_ID'];

console.log('📋 必需配置项:');
requiredEnvVars.forEach(varName => {
  const value = process.env[varName];
  const isValid = value && value.trim().length > 0;

  if (isValid) {
    // 隐藏敏感值，只显示部分
    const masked = value.substring(0, 10) + (value.length > 10 ? '...' : '');
    console.log(`  ✅ ${varName} = ${masked}`);
  } else {
    console.log(`  ❌ ${varName} = (未设置或为空)`);
    allValid = false;
  }
});

console.log('\n📋 可选配置项:');
const optionalEnvVars = ['GITHUB_TOKEN'];
optionalEnvVars.forEach(varName => {
  const value = process.env[varName];
  if (value) {
    const masked = value.substring(0, 10) + (value.length > 10 ? '...' : '');
    console.log(`  ✅ ${varName} = ${masked}`);
  } else {
    console.log(`  ℹ️  ${varName} = (未设置 - 将使用 GitHub 默认限流 60 次/小时)`);
  }
});

console.log('\n🌐 AI 配置:');
const baseUrl = process.env.AI_BASE_URL || 'http://localhost:3333/v1';
const modelId = process.env.AI_MODEL_ID || 'sensenova-6.8-flash-lite';
console.log(`  Base URL: ${baseUrl}`);
console.log(`  Model ID: ${modelId}`);

console.log('\n' + '='.repeat(50));

if (allValid) {
  console.log('✅ 所有必需配置项已正确设置');
  process.exit(0);
} else {
  console.log('⚠️  存在未设置的必需配置项');
  console.log('\n请在 .env 文件中填写以下配置:');
  requiredEnvVars.forEach(varName => {
    if (!process.env[varName]) {
      console.log(`  ${varName}=<your_value>`);
    }
  });
  process.exit(1);
}
