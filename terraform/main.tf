terraform {
  required_version = ">= 1.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

# ------------------------------------------------------------
# VPC & Networking
# ------------------------------------------------------------
resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = {
    Name = "${var.project_name}-vpc"
  }
}

resource "aws_subnet" "main" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "${var.aws_region}a"

  map_public_ip_on_launch = true

  tags = {
    Name = "${var.project_name}-subnet"
  }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name = "${var.project_name}-igw"
  }
}

resource "aws_route_table" "main" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = {
    Name = "${var.project_name}-route-table"
  }
}

resource "aws_route_table_association" "main" {
  subnet_id      = aws_subnet.main.id
  route_table_id = aws_route_table.main.id
}

# ------------------------------------------------------------
# Security Group
# ------------------------------------------------------------
resource "aws_security_group" "web" {
  name        = "${var.project_name}-sg"
  description = "Allow HTTP, HTTPS, SSH, and Node app port"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]  # TODO: restrict to your IP
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "${var.project_name}-sg"
  }
}

# ------------------------------------------------------------
# EC2 Instance
# ------------------------------------------------------------
resource "aws_instance" "web" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.main.id
  vpc_security_group_ids = [aws_security_group.web.id]
  key_name               = var.key_name
  associate_public_ip_address = true

  user_data = templatefile("${path.module}/userdata.sh.tpl", {
    project_name  = var.project_name
    app_port      = var.app_port
    git_repo      = var.git_repo
    git_branch    = var.git_branch
    domain_name   = var.domain_name
    admin_email   = var.admin_email
  })

  tags = {
    Name = "${var.project_name}-server"
  }
}

# ------------------------------------------------------------
# Elastic IP (optional stable IP)
# ------------------------------------------------------------
resource "aws_eip" "web" {
  instance = aws_instance.web.id
  vpc      = true

  tags = {
    Name = "${var.project_name}-eip"
  }
}

# ------------------------------------------------------------
# Data Sources
# ------------------------------------------------------------
data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server-*"]
  }
}

data "aws_caller_id" "current" {}

# ------------------------------------------------------------
# Route 53 Hosted Zone (only if domain_name is provided)
# ------------------------------------------------------------
resource "aws_route53_zone" "main" {
  count  = var.domain_name != "" ? 1 : 0
  name   = var.domain_name
  comment = "Managed by Terraform for ${var.project_name}"

  tags = {
    Name = "${var.project_name}-dns-zone"
  }
}

# ------------------------------------------------------------
# Route 53 A Record - root domain
# ------------------------------------------------------------
resource "aws_route53_record" "root" {
  count = var.domain_name != "" ? 1 : 0
  zone_id = aws_route53_zone.main[0].id
  name    = var.domain_name
  type    = "A"
  ttl     = 300
  records = [aws_instance.web.public_ip]
}

# ------------------------------------------------------------
# Route 53 A Record - www subdomain
# ------------------------------------------------------------
resource "aws_route53_record" "www" {
  count = var.domain_name != "" ? 1 : 0
  zone_id = aws_route53_zone.main[0].id
  name    = "www.${var.domain_name}"
  type    = "A"
  ttl     = 300
  records = [aws_instance.web.public_ip]
}

# ------------------------------------------------------------
# Outputs
# ------------------------------------------------------------
output "instance_public_ip" {
  value = aws_instance.web.public_ip
}

output "instance_public_dns" {
  value = aws_instance.web.public_dns
}

output "elastic_ip" {
  value = aws_eip.web.public_ip
}

output "ssh_command" {
  value = "ssh -i ${var.key_name}.pem ubuntu@${aws_instance.web.public_ip}"
}

output "app_url_http" {
  value = "http://${aws_instance.web.public_dns}"
}

output "app_url_https" {
  value = "https://${var.domain_name}"
}
