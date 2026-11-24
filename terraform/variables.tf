variable "project_name" {
  description = "Project name prefix for resources"
  type        = string
  default     = "lumen-marketing"
}

variable "aws_region" {
  description = "AWS region"
  type        = string
  default     = "us-east-1"
}

variable "instance_type" {
  description = "EC2 instance type"
  type        = string
  default     = "t3.micro"
}

variable "key_name" {
  description = "Name of the EC2 key pair (must exist in AWS)"
  type        = string
  description = "Create one in EC2 > Key Pairs, or leave empty to skip SSH"
  default     = ""
}

variable "app_port" {
  description = "Port the Node app runs on"
  type        = number
  default     = 3000
}

variable "git_repo" {
  description = "GitHub repository URL to clone"
  type        = string
  default     = "https://github.com/YOUR_USERNAME/marketing.git"
}

variable "git_branch" {
  description = "Git branch to deploy"
  type        = string
  default     = "main"
}

variable "domain_name" {
  description = "Your custom domain (e.g. example.com). Leave empty to skip Route 53."
  type        = string
  default     = ""
}

variable "admin_email" {
  description = "Email for Let's Encrypt / Certbot"
  type        = string
  default     = "admin@example.com"
}
