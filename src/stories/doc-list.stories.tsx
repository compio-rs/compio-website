import type { Meta, StoryObj } from '@storybook/react'
import referenceSummary from 'content/reference/summary'
import tutorialSummary from 'content/tutorial/summary'
import ContentList from '@/components/base/content-list'

const meta: Meta<typeof ContentList> = {
  component: ContentList,
}

type Story = StoryObj<typeof ContentList>

export const Reference: Story = {
  args: {
    list: referenceSummary,
  },
}

export const Tutorial: Story = {
  args: {
    list: tutorialSummary,
  },
}

export default meta
