import React from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  Radar,
  RadarChart as RechartsRadar,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  ResponsiveContainer,
} from 'recharts';

export default function RadarChart({ scores = {} }) {
  const { t } = useLanguage();
  const data = Object.entries(scores).map(([id, score]) => ({ category: t(`categories.${id}`), score }));

  return (
    <div style={{ width: '100%', height: '300px' }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsRadar data={data}>
          <PolarGrid stroke="#333333" />
          <PolarAngleAxis dataKey="category" stroke="#999999" tick={{ fill: '#E5E2E1', fontSize: 12 }} />
          <PolarRadiusAxis angle={30} domain={[0, 10]} stroke="#444444" />
          <Radar name="Skor" dataKey="score" stroke="#FF0000" fill="#FF0000" fillOpacity={0.3} />
        </RechartsRadar>
      </ResponsiveContainer>
    </div>
  );
}
